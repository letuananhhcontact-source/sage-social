import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Errors Windows returns when an SMB share drops mid-copy. Worth waiting for, not worth aborting. */
const TRANSIENT_CODES = new Set([
  'EBUSY',
  'EPERM',
  'EACCES',
  'EIO',
  'UNKNOWN',
  'ETIMEDOUT',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ECONNRESET',
  'ENOTCONN',
  'EPIPE',
  'EMFILE'
]);

const TMP_SUFFIX = '.sage-tmp';

export class TransferCancelledError extends Error {
  constructor() {
    super('Đã dừng chuyển dữ liệu');
    this.name = 'TransferCancelledError';
  }
}

export interface TreeFile {
  relPath: string;
  size: number;
  mtimeMs: number;
}

export interface MirrorProgress {
  doneFiles: number;
  totalFiles: number;
  doneBytes: number;
  totalBytes: number;
  currentFile: string;
}

export interface MirrorOptions {
  signal?: AbortSignal;
  concurrency?: number;
  attempts?: number;
  retryDelayMs?: number;
  ignoredDirs?: Set<string>;
  onProgress?: (progress: MirrorProgress) => void;
  /** Called between retries so the caller can wait for the share to come back. */
  waitForNetwork?: (signal?: AbortSignal) => Promise<void>;
}

export interface MirrorResult {
  totalFiles: number;
  totalBytes: number;
  copiedFiles: number;
  copiedBytes: number;
  /** Files whose name already existed with different content; the incoming one got a new name. */
  renamedFiles: number;
}

function isTransient(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code;
  return Boolean(code && TRANSIENT_CODES.has(code));
}

function throwIfCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) throw new TransferCancelledError();
}

/**
 * Lists every file below `root`. A missing root is an empty tree; any other read error is thrown,
 * because a half-read listing would make an incomplete copy look finished.
 */
export async function listTree(
  root: string,
  options: { signal?: AbortSignal; ignoredDirs?: Set<string> } = {}
): Promise<TreeFile[]> {
  const files: TreeFile[] = [];
  const walk = async (relDir: string): Promise<void> => {
    throwIfCancelled(options.signal);
    const entries = await fs.readdir(path.join(root, relDir), { withFileTypes: true });
    for (const entry of entries) {
      const relPath = path.join(relDir, entry.name);
      if (entry.isDirectory()) {
        if (options.ignoredDirs?.has(entry.name)) continue;
        await walk(relPath);
      } else if (entry.isFile()) {
        if (entry.name.endsWith(TMP_SUFFIX) || entry.name.endsWith('.prism-tmp')) continue;
        const stat = await fs.stat(path.join(root, relPath));
        files.push({ relPath, size: stat.size, mtimeMs: stat.mtimeMs });
      }
    }
  };

  try {
    await fs.access(root);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw err;
  }
  await walk('');
  return files;
}

export function sumBytes(files: TreeFile[]): number {
  return files.reduce((total, file) => total + file.size, 0);
}

async function statOrNull(target: string): Promise<{ size: number; mtimeMs: number } | null> {
  try {
    const stat = await fs.stat(target);
    return stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw err;
  }
}

/** FAT/SMB servers may round timestamps to 2 seconds. */
function sameFile(a: { size: number; mtimeMs: number }, b: { size: number; mtimeMs: number }): boolean {
  return a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) <= 2_000;
}

async function hashFile(target: string): Promise<string> {
  const handle = await fs.open(target, 'r');
  try {
    const hash = crypto.createHash('sha256');
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
    }
    return hash.digest('hex');
  } finally {
    await handle.close();
  }
}

/**
 * Picks "name (2).ext" when a different file already owns the name, so nothing is overwritten.
 * Reuses the renamed copy of an earlier run, so repeating a transfer does not pile up duplicates.
 */
async function resolveNameClash(
  dest: string,
  incoming: TreeFile
): Promise<{ target: string; alreadyThere: boolean }> {
  const parsed = path.parse(dest);
  for (let i = 2; ; i += 1) {
    const target = path.join(parsed.dir, `${parsed.name} (${i})${parsed.ext}`);
    const existing = await statOrNull(target);
    if (!existing) return { target, alreadyThere: false };
    if (sameFile(existing, incoming)) return { target, alreadyThere: true };
  }
}

/**
 * Copies one file through a temporary sibling and checks the size before giving it its real name,
 * so an interrupted copy never leaves a truncated file under the final name. The temporary name is
 * the same on every try: when the drive vanished before it could be deleted, the retry reuses it.
 */
export async function copyFileVerified(src: string, dest: string): Promise<void> {
  const tmp = `${dest}.${os.hostname()}${TMP_SUFFIX}`;
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    const before = await fs.stat(src);
    await fs.copyFile(src, tmp);
    const written = await fs.stat(tmp);
    if (written.size !== before.size) {
      throw Object.assign(new Error(`Tệp sao chép bị thiếu dữ liệu: ${path.basename(src)}`), {
        code: 'EIO'
      });
    }
    await fs.utimes(tmp, before.atime, before.mtime).catch(() => {});
    await fs.rename(tmp, dest);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
}

/**
 * Copies a folder tree into `dest`: resumable (files already there are skipped), never deletes or
 * overwrites a different file, retries through short network drops, and re-checks every file at
 * the end. The source is only ever read.
 */
export async function mirrorTree(
  src: string,
  dest: string,
  options: MirrorOptions = {}
): Promise<MirrorResult> {
  const { signal } = options;
  const attempts = Math.max(1, options.attempts ?? 6);
  const retryDelayMs = options.retryDelayMs ?? 1_500;
  const files = await listTree(src, { signal, ignoredDirs: options.ignoredDirs });
  const progress: MirrorProgress = {
    doneFiles: 0,
    totalFiles: files.length,
    doneBytes: 0,
    totalBytes: sumBytes(files),
    currentFile: ''
  };
  const result: MirrorResult = {
    totalFiles: files.length,
    totalBytes: progress.totalBytes,
    copiedFiles: 0,
    copiedBytes: 0,
    renamedFiles: 0
  };
  const landed = new Map<string, TreeFile>();
  options.onProgress?.({ ...progress });

  const copyOne = async (file: TreeFile): Promise<void> => {
    const from = path.join(src, file.relPath);
    let to = path.join(dest, file.relPath);
    for (let attempt = 1; ; attempt += 1) {
      throwIfCancelled(signal);
      try {
        const existing = await statOrNull(to);
        if (existing && sameFile(existing, file)) break;
        let renamed = false;
        if (existing) {
          if (existing.size === file.size && (await hashFile(from)) === (await hashFile(to))) break;
          const clash = await resolveNameClash(path.join(dest, file.relPath), file);
          to = clash.target;
          if (clash.alreadyThere) break;
          renamed = true;
        }
        await copyFileVerified(from, to);
        result.copiedFiles += 1;
        result.copiedBytes += file.size;
        if (renamed) result.renamedFiles += 1;
        break;
      } catch (err) {
        if (err instanceof TransferCancelledError) throw err;
        const sourceGone =
          (err as NodeJS.ErrnoException)?.code === 'ENOENT' && !options.waitForNetwork;
        if (attempt >= attempts || sourceGone || (!isTransient(err) && !options.waitForNetwork)) {
          const reason = err instanceof Error ? err.message : String(err);
          throw new Error(`Không sao chép được "${file.relPath}": ${reason}`);
        }
        await options.waitForNetwork?.(signal);
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
    landed.set(to, file);
    progress.doneFiles += 1;
    progress.doneBytes += file.size;
    progress.currentFile = file.relPath;
    options.onProgress?.({ ...progress });
  };

  const queue = [...files];
  let failure: unknown = null;
  const worker = async (): Promise<void> => {
    while (!failure) {
      const next = queue.shift();
      if (!next) return;
      try {
        await copyOne(next);
      } catch (err) {
        failure = failure ?? err;
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, options.concurrency ?? 3), 8) }, worker)
  );
  if (failure) throw failure;

  for (const [target, file] of landed) {
    throwIfCancelled(signal);
    const stat = await statOrNull(target);
    if (!stat || stat.size !== file.size) {
      throw new Error(`Kiểm tra lại thấy tệp chưa khớp: ${file.relPath}`);
    }
  }
  return result;
}

/** Throws when `dest` is missing any file of `src`, or holds it with another size. */
export async function assertTreeCopied(
  src: string,
  dest: string,
  ignoredDirs?: Set<string>,
  ignoredFile?: (name: string) => boolean
): Promise<void> {
  const files = await listTree(src, { ignoredDirs });
  for (const file of files) {
    if (ignoredFile?.(path.basename(file.relPath))) continue;
    const stat = await statOrNull(path.join(dest, file.relPath));
    if (!stat || stat.size !== file.size) {
      throw new Error(`Bản tải về từ ổ Network chưa đủ (thiếu ${file.relPath})`);
    }
  }
}

export async function freeBytesAt(target: string): Promise<number> {
  let dir = path.resolve(target);
  for (;;) {
    try {
      const stats = await fs.statfs(dir);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      const parent = path.dirname(dir);
      if (parent === dir) return 0;
      dir = parent;
    }
  }
}
