import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { LegacyDataInfo } from '@shared/types';
import { LEGACY_CONFIG_FILE_NAME } from './appStore';
import { probeLocalStorageWritable } from './networkDrive';

const execFileAsync = promisify(execFile);

export interface StorageBootstrapConfig {
  schemaVersion: number;
  initialized: boolean;
  dataStoragePath: string;
  updatedAt: string;
  /**
   * The folder the data was just moved from. Chromium locks the cookies of an opened account until
   * the app exits, so those files are copied by the next start, before any account opens.
   */
  finishMoveFrom?: string;
}

export interface StorageTargetValidation {
  valid: boolean;
  normalizedPath: string;
  error?: string;
}

export function getBootstrapConfigPath(appDataDir: string): string {
  return path.join(appDataDir, 'Sage Social', 'storage-bootstrap.json');
}

export function readStorageBootstrapSync(bootstrapFilePath: string): StorageBootstrapConfig | null {
  try {
    if (!fsSync.existsSync(bootstrapFilePath)) return null;
    const raw = fsSync.readFileSync(bootstrapFilePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<StorageBootstrapConfig>;
    if (!parsed || typeof parsed.dataStoragePath !== 'string' || !parsed.dataStoragePath.trim()) {
      return null;
    }
    return {
      schemaVersion: typeof parsed.schemaVersion === 'number' ? parsed.schemaVersion : 1,
      initialized: Boolean(parsed.initialized),
      dataStoragePath: path.resolve(parsed.dataStoragePath.trim()),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      ...(typeof parsed.finishMoveFrom === 'string' && parsed.finishMoveFrom.trim()
        ? { finishMoveFrom: path.resolve(parsed.finishMoveFrom.trim()) }
        : {})
    };
  } catch {
    return null;
  }
}

export async function writeStorageBootstrap(
  bootstrapFilePath: string,
  dataStoragePath: string,
  finishMoveFrom?: string
): Promise<StorageBootstrapConfig> {
  const normalized = path.resolve(dataStoragePath.trim());
  const config: StorageBootstrapConfig = {
    schemaVersion: 1,
    initialized: true,
    dataStoragePath: normalized,
    updatedAt: new Date().toISOString(),
    ...(finishMoveFrom ? { finishMoveFrom: path.resolve(finishMoveFrom) } : {})
  };

  await fs.mkdir(path.dirname(bootstrapFilePath), { recursive: true });
  const suffix = crypto.randomBytes(3).toString('hex');
  const tmpPath = `${bootstrapFilePath}.${process.pid}.${Date.now()}.${suffix}.tmp`;
  try {
    await fs.writeFile(tmpPath, JSON.stringify(config, null, 2), 'utf8');
    await fs.rename(tmpPath, bootstrapFilePath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
  return config;
}

/**
 * Synchronous pre-ready check used before `app.setPath('userData', ...)`.
 * Verifies the configured data directory can be created and written to so a missing
 * secondary drive never crashes Electron startup.
 */
export function isStoragePathAccessibleSync(targetPath: string): boolean {
  try {
    const normalized = path.resolve(targetPath.trim());
    const root = path.parse(normalized).root;
    if (root && !fsSync.existsSync(root)) {
      return false;
    }
    fsSync.mkdirSync(normalized, { recursive: true });
    const probe = path.join(normalized, `.sage-boot-${process.pid}-${Date.now()}.tmp`);
    fsSync.writeFileSync(probe, 'ok', 'utf8');
    fsSync.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

/** Chromium keeps `lockfile` open exclusively for as long as an app runs on a data folder. */
export async function isDataFolderInUse(dataDir: string): Promise<boolean> {
  try {
    const handle = await fs.open(path.join(dataDir, 'lockfile'), 'r+');
    await handle.close();
    return false;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code !== 'ENOENT';
  }
}

export async function readLegacyDataInfo(dataPath: string): Promise<LegacyDataInfo | null> {
  try {
    const raw = await fs.readFile(path.join(dataPath, LEGACY_CONFIG_FILE_NAME), 'utf8');
    const parsed = JSON.parse(raw) as {
      accounts?: unknown[];
      settings?: { networkVaultPath?: string };
    };
    if (!Array.isArray(parsed.accounts) || parsed.accounts.length === 0) return null;
    return {
      dataPath,
      accountCount: parsed.accounts.length,
      networkVaultPath: parsed.settings?.networkVaultPath || '',
      inUse: await isDataFolderInUse(dataPath)
    };
  } catch {
    return null;
  }
}

async function findPrismInstallFolders(): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const root = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall';
  try {
    const { stdout } = await execFileAsync('reg.exe', ['query', root, '/s', '/f', 'Prism Social'], {
      timeout: 3000,
      windowsHide: true,
      encoding: 'utf8'
    });
    return Array.from(stdout.matchAll(/(?:InstallLocation|DisplayIcon)\s+REG_SZ\s+(.+)/g), (m) => {
      const value = m[1].trim().replace(/^"|"$|,\d+$/g, '');
      return /\.(exe|ico)$/i.test(value) ? path.dirname(value) : value;
    });
  } catch {
    return [];
  }
}

/** Finds the data folder of the earlier Prism Social app, which sat next to its install folder. */
export async function findLegacyPrismData(exePath: string): Promise<LegacyDataInfo | null> {
  const installFolders = [path.dirname(exePath), ...(await findPrismInstallFolders())];
  const candidates = [
    ...installFolders.map((dir) => path.join(path.dirname(dir), 'PrismSocialData')),
    'D:\\PrismSocialData'
  ];
  for (const candidate of new Set(candidates.map((c) => path.resolve(c)))) {
    const info = await readLegacyDataInfo(candidate);
    if (info) return info;
  }
  return null;
}

function isNestedPath(parentCandidate: string, childCandidate: string): boolean {
  const rel = path.relative(parentCandidate, childCandidate);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Validates a user-selected local storage path (Drive C:, Drive D:, or custom folder)
 * before initializing or migrating Sage Social data.
 */
export async function validateStorageTargetPath(
  targetPath: string,
  currentPath?: string
): Promise<StorageTargetValidation> {
  const trimmed = (targetPath || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      normalizedPath: '',
      error: 'Vui lòng chọn hoặc nhập thư mục lưu dữ liệu.'
    };
  }

  if (trimmed.startsWith('\\\\')) {
    return {
      valid: false,
      normalizedPath: trimmed,
      error:
        'Thư mục lưu chính cần nằm trên ổ đĩa cục bộ (ví dụ ổ C: hoặc ổ D:). Để dùng ổ đĩa mạng, hãy bật tùy chọn Ổ đĩa Network Vault.'
    };
  }

  const normalized = path.resolve(trimmed);

  // Prevent using a raw drive root like C:\ or D:\ directly as the data folder
  const parsedRoot = path.parse(normalized).root;
  if (parsedRoot && normalized.toLowerCase() === parsedRoot.toLowerCase()) {
    return {
      valid: false,
      normalizedPath: normalized,
      error: `Vui lòng chọn một thư mục con (ví dụ ${path.join(parsedRoot, 'SageSocialData')}) thay vì thư mục gốc ổ đĩa.`
    };
  }

  if (currentPath && currentPath.trim()) {
    const normalizedCurrent = path.resolve(currentPath.trim());
    const same =
      process.platform === 'win32'
        ? normalized.toLowerCase() === normalizedCurrent.toLowerCase()
        : normalized === normalizedCurrent;

    if (!same) {
      const a = process.platform === 'win32' ? normalizedCurrent.toLowerCase() : normalizedCurrent;
      const b = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
      if (isNestedPath(a, b) || isNestedPath(b, a)) {
        return {
          valid: false,
          normalizedPath: normalized,
          error:
            'Thư mục lưu mới không được nằm bên trong hoặc bao trùm thư mục dữ liệu hiện tại.'
        };
      }
    }
  }

  const access = await probeLocalStorageWritable(normalized);
  if (!access.reachable || !access.writable) {
    return {
      valid: false,
      normalizedPath: normalized,
      error: access.error || `Không có quyền ghi vào thư mục: ${normalized}`
    };
  }

  return {
    valid: true,
    normalizedPath: normalized
  };
}
