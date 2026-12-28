import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { LocalDriveOption, NetworkDriveOption } from '@shared/types';

const execFileAsync = promisify(execFile);

export interface PathAccessResult {
  reachable: boolean;
  writable: boolean;
  error?: string;
}

/** Probes whose filesystem call is still stuck inside Windows, keyed by path. */
const hangingProbes = new Map<string, Promise<PathAccessResult>>();

/**
 * Probes whether a local or SMB/UNC path is reachable and writable within a short timeout
 * so an offline network share never hangs Electron startup or UI interactions.
 *
 * A timed-out call keeps occupying one of Node's few filesystem threads until Windows gives up on
 * the dead share, so a second probe joins the stuck one instead of blocking another thread
 * (four stuck probes used to freeze every file operation of the app, local ones included).
 *
 * `deep: false` only reads the folder; the default also writes a small file to prove write access.
 */
export async function probePathAccess(
  targetPath: string,
  timeoutMs = 2500,
  options: { deep?: boolean } = {}
): Promise<PathAccessResult> {
  const deep = options.deep !== false;
  if (!targetPath || !targetPath.trim()) {
    return { reachable: false, writable: false, error: 'Chưa cấu hình đường dẫn ổ đĩa Network' };
  }

  const normalized = path.normalize(targetPath.trim());

  const work = async (): Promise<PathAccessResult> => {
    try {
      // Check target directory; if it's a new vault folder directly on a drive/share root
      // (e.g. Z:\SageSocialVault before first creation), allow probing the immediate parent root ONLY.
      let probeDir = normalized;
      let exists = false;
      try {
        const stat = await fs.stat(probeDir);
        exists = stat.isDirectory();
      } catch {
        const parent = path.dirname(probeDir);
        const root = path.parse(probeDir).root;
        const isDirectChildOfRoot =
          Boolean(parent) &&
          parent !== probeDir &&
          (parent.toLowerCase() === root.toLowerCase() || /^\\\\[^\\]+\\[^\\]+\\?$/.test(parent));
        if (isDirectChildOfRoot) {
          try {
            const stat = await fs.stat(parent);
            if (stat.isDirectory()) {
              probeDir = parent;
              exists = true;
            }
          } catch {
            exists = false;
          }
        }
      }

      if (!exists) {
        return {
          reachable: false,
          writable: false,
          error: `Không tìm thấy ổ đĩa hoặc thư mục mạng: ${normalized}`
        };
      }

      if (!deep) return { reachable: true, writable: true };

      // Test write permissions via a transient probe file only inside an existing directory
      const testFile = path.join(
        probeDir,
        `.sage-probe-${process.pid}-${Date.now()}.tmp`
      );
      try {
        await fs.writeFile(testFile, 'ok', 'utf8');
        await fs.unlink(testFile).catch(() => {});
        return { reachable: true, writable: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          reachable: true,
          writable: false,
          error: `Ổ đĩa truy cập được nhưng không có quyền ghi: ${msg}`
        };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { reachable: false, writable: false, error: msg };
    }
  };

  const hangKey = `${deep ? 'rw' : 'r'}|${normalized.toLowerCase()}`;
  let running = hangingProbes.get(hangKey);
  if (!running) {
    running = work().finally(() => hangingProbes.delete(hangKey));
    hangingProbes.set(hangKey, running);
  }

  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race<PathAccessResult>([
      running,
      new Promise<PathAccessResult>((resolve) => {
        timer = setTimeout(() => {
          resolve({
            reachable: false,
            writable: false,
            error: `Quá thời gian kết nối tới ổ đĩa mạng (${timeoutMs}ms)`
          });
        }, timeoutMs);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Probes whether a local directory path (e.g. D:\SageSocialData or C:\Users\Name\SageSocialData)
 * resides on an existing drive and can be written to, walking up to the nearest existing ancestor
 * if the leaf folder has not been created yet.
 */
export async function probeLocalStorageWritable(targetPath: string): Promise<PathAccessResult> {
  if (!targetPath || !targetPath.trim()) {
    return { reachable: false, writable: false, error: 'Đường dẫn thư mục trống' };
  }

  const normalized = path.resolve(targetPath.trim());
  const root = path.parse(normalized).root;

  try {
    await fs.stat(root);
  } catch {
    return {
      reachable: false,
      writable: false,
      error: `Không tìm thấy ổ đĩa ${root || normalized} trên máy tính`
    };
  }

  let probeDir = normalized;
  while (true) {
    try {
      const st = await fs.stat(probeDir);
      if (st.isDirectory()) break;
      return {
        reachable: true,
        writable: false,
        error: `Đường dẫn đã tồn tại dưới dạng tệp tin, không phải thư mục: ${probeDir}`
      };
    } catch {
      const parent = path.dirname(probeDir);
      if (!parent || parent === probeDir) {
        return {
          reachable: false,
          writable: false,
          error: `Không thể truy cập thư mục gốc cho: ${normalized}`
        };
      }
      probeDir = parent;
    }
  }

  const testFile = path.join(probeDir, `.sage-local-probe-${process.pid}-${Date.now()}.tmp`);
  try {
    await fs.writeFile(testFile, 'ok', 'utf8');
    await fs.unlink(testFile).catch(() => {});
    return { reachable: true, writable: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      reachable: true,
      writable: false,
      error: `Không có quyền ghi vào "${probeDir}": ${msg}`
    };
  }
}

/**
 * Computes the cleanest writable default SageSocialData folder for a given drive letter.
 * On the OS/home drive (typically C:), uses `<UserHome>\SageSocialData` so Windows UAC/ACL
 * on `C:\` root never blocks standard users. On secondary drives (D:, E:, ...), uses `D:\SageSocialData`.
 */
export function buildSuggestedLocalDataPath(driveLetter: string): string {
  const upper = driveLetter.replace(/:\\?$/, '').toUpperCase();
  if (process.platform !== 'win32') {
    return path.join(os.homedir(), 'SageSocialData');
  }
  const homeDir = os.homedir();
  const homeDrive = path.parse(homeDir).root.slice(0, 1).toUpperCase();
  if (upper === homeDrive) {
    return path.join(homeDir, 'SageSocialData');
  }
  return `${upper}:\\SageSocialData`;
}

async function readDriveSpaceStats(
  rootPath: string
): Promise<{ freeBytes: number; totalBytes: number } | null> {
  try {
    const stats = await fs.statfs(rootPath);
    const bsize = Number(stats.bsize || 0);
    const totalBytes = Number(stats.blocks || 0) * bsize;
    const freeBytes = Number(stats.bavail || stats.bfree || 0) * bsize;
    return { freeBytes, totalBytes };
  } catch {
    return null;
  }
}

/**
 * Detects fixed local storage drives (prioritizing C: and D:, plus any extra local disks)
 * with live free/total space and writability status for the First-Run setup & Settings UI.
 */
export async function detectLocalStorageDrives(): Promise<LocalDriveOption[]> {
  if (process.platform !== 'win32') {
    const home = os.homedir();
    const suggestedPath = path.join(home, 'SageSocialData');
    const space = (await readDriveSpaceStats(home)) || { freeBytes: 0, totalBytes: 0 };
    const access = await probeLocalStorageWritable(suggestedPath);
    return [
      {
        letter: 'HOME',
        root: path.parse(home).root || '/',
        label: 'Thư mục người dùng',
        suggestedPath,
        freeBytes: space.freeBytes,
        totalBytes: space.totalBytes,
        writable: access.writable,
        recommended: true
      }
    ];
  }

  let rawDisks: Array<{ letter: string; label: string; freeBytes: number; totalBytes: number }> = [];

  try {
    const psCommand =
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID, VolumeName, FreeSpace, Size | ConvertTo-Json -Compress";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      { timeout: 3500, windowsHide: true, encoding: 'utf8' }
    );
    const raw = stdout.trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (!item || typeof item.DeviceID !== 'string') continue;
        const letter = item.DeviceID.replace(/[^A-Za-z]/g, '').toUpperCase();
        if (!letter) continue;
        rawDisks.push({
          letter,
          label: typeof item.VolumeName === 'string' ? item.VolumeName.trim() : '',
          freeBytes: Number(item.FreeSpace || 0),
          totalBytes: Number(item.Size || 0)
        });
      }
    }
  } catch {
    // Fast pure-Node fallback via fs.statfs if PowerShell CIM query fails or times out
  }

  if (rawDisks.length === 0) {
    for (const letter of ['C', 'D', 'E', 'F']) {
      const root = `${letter}:\\`;
      const space = await readDriveSpaceStats(root);
      if (space && space.totalBytes > 0) {
        rawDisks.push({
          letter,
          label: letter === 'C' ? 'Hệ thống' : 'Dữ liệu',
          freeBytes: space.freeBytes,
          totalBytes: space.totalBytes
        });
      }
    }
  }

  // Sort C:, D: first, then alphabetically for any additional local disks
  rawDisks = rawDisks.sort((a, b) => {
    const rank = (l: string): number => (l === 'C' ? 0 : l === 'D' ? 1 : 2);
    const diff = rank(a.letter) - rank(b.letter);
    return diff !== 0 ? diff : a.letter.localeCompare(b.letter);
  });

  const options: LocalDriveOption[] = [];
  for (const disk of rawDisks) {
    const root = `${disk.letter}:\\`;
    const suggestedPath = buildSuggestedLocalDataPath(disk.letter);
    const access = await probeLocalStorageWritable(suggestedPath);
    options.push({
      letter: disk.letter,
      root,
      label: disk.label,
      suggestedPath,
      freeBytes: disk.freeBytes,
      totalBytes: disk.totalBytes,
      writable: access.writable,
      recommended: false
    });
  }

  // Recommend Drive D: if present and writable with >= 512MB free (keeps Windows C: clean),
  // otherwise recommend the writable drive with the most free space (typically C: on single-drive PCs).
  const driveD = options.find((d) => d.letter === 'D' && d.writable && d.freeBytes >= 512 * 1024 * 1024);
  if (driveD) {
    driveD.recommended = true;
  } else {
    const writable = options.filter((d) => d.writable);
    if (writable.length > 0) {
      const best = [...writable].sort((a, b) => b.freeBytes - a.freeBytes)[0];
      best.recommended = true;
    } else if (options.length > 0) {
      options[0].recommended = true;
    }
  }

  return options;
}

/**
 * Auto-detects mapped Windows network drives (e.g., Z:\ -> \\server\share)
 * using PowerShell Get-PSDrive with non-blocking timeout.
 */
export async function detectWindowsNetworkDrives(): Promise<NetworkDriveOption[]> {
  if (process.platform !== 'win32') {
    return [];
  }

  try {
    const psCommand =
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-PSDrive -PSProvider FileSystem | Select-Object Name, Root, DisplayRoot | ConvertTo-Json -Compress";
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCommand],
      { timeout: 4000, windowsHide: true, encoding: 'utf8' }
    );

    const raw = stdout.trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const items = Array.isArray(parsed) ? parsed : [parsed];

    const drives: NetworkDriveOption[] = [];
    for (const item of items) {
      if (!item || typeof item.Root !== 'string') continue;
      const displayRoot = typeof item.DisplayRoot === 'string' ? item.DisplayRoot : '';
      const isNetwork = displayRoot.startsWith('\\\\');
      if (!isNetwork) continue;

      const access = await probePathAccess(item.Root, 1500);
      drives.push({
        letter: String(item.Name || ''),
        root: item.Root,
        displayRoot,
        isNetwork: true,
        writable: access.writable
      });
    }
    return drives;
  } catch {
    return [];
  }
}

/**
 * Rewrites `Z:\\folder` as `\\\\server\\share\\folder` using the UNC root Windows mapped to the letter.
 * Returns '' when the path is not on that drive letter.
 */
export function toUncPath(mappedPath: string, driveRoot: string, uncRoot: string): string {
  const letter = /^([A-Za-z]:)/.exec(mappedPath.trim())?.[1];
  const rootLetter = /^([A-Za-z]:)/.exec(driveRoot.trim())?.[1];
  if (!letter || !rootLetter || letter.toLowerCase() !== rootLetter.toLowerCase()) return '';
  if (!uncRoot.startsWith('\\\\')) return '';
  const rest = path.win32.normalize(mappedPath.trim()).slice(letter.length).replace(/^\\+/, '');
  const base = uncRoot.replace(/\\+$/, '');
  return rest ? `${base}\\${rest}` : base;
}

/**
 * Builds a clean suggested Vault folder path from detected network drives.
 */
export function suggestDefaultVaultPath(drives: NetworkDriveOption[]): string {
  const preferred = drives.find((d) => d.isNetwork && d.writable) || drives[0];
  if (!preferred) return '';
  return path.join(preferred.root, 'SageSocialVault');
}
