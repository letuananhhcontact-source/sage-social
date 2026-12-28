import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildSuggestedLocalDataPath,
  detectLocalStorageDrives
} from '../src/main/services/networkDrive';
import { NetworkVaultService } from '../src/main/services/networkVault';
import {
  getBootstrapConfigPath,
  isStoragePathAccessibleSync,
  readStorageBootstrapSync,
  validateStorageTargetPath,
  writeStorageBootstrap
} from '../src/main/services/storageBootstrap';

describe('Storage Bootstrap & Local Drive Relocation', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-storage-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('persists and reads storage bootstrap pointer atomically', async () => {
    const bootPath = getBootstrapConfigPath(tmpDir);
    expect(readStorageBootstrapSync(bootPath)).toBeNull();

    const targetDir = path.join(tmpDir, 'SageSocialData');
    const written = await writeStorageBootstrap(bootPath, targetDir);
    expect(written.initialized).toBe(true);
    expect(written.dataStoragePath).toBe(path.resolve(targetDir));

    const loaded = readStorageBootstrapSync(bootPath);
    expect(loaded).not.toBeNull();
    expect(loaded!.initialized).toBe(true);
    expect(loaded!.dataStoragePath).toBe(path.resolve(targetDir));
    expect(isStoragePathAccessibleSync(targetDir)).toBe(true);
  });

  it('validates local storage paths and blocks UNC, raw drive roots, and nested folders', async () => {
    const currentDir = path.join(tmpDir, 'current-data');
    const nestedChild = path.join(currentDir, 'subdir');
    const validSibling = path.join(tmpDir, 'new-drive-data');
    await fs.mkdir(currentDir, { recursive: true });

    const uncCheck = await validateStorageTargetPath('\\\\server\\share\\SageSocialData');
    expect(uncCheck.valid).toBe(false);

    if (process.platform === 'win32') {
      const rootCheck = await validateStorageTargetPath('C:\\');
      expect(rootCheck.valid).toBe(false);
    }

    const nestedCheck = await validateStorageTargetPath(nestedChild, currentDir);
    expect(nestedCheck.valid).toBe(false);

    const parentCheck = await validateStorageTargetPath(tmpDir, currentDir);
    expect(parentCheck.valid).toBe(false);

    const validCheck = await validateStorageTargetPath(validSibling, currentDir);
    expect(validCheck.valid).toBe(true);
    expect(validCheck.normalizedPath).toBe(path.resolve(validSibling));
  });

  it('detects available local storage drives and builds clean suggested paths', async () => {
    const drives = await detectLocalStorageDrives();
    expect(drives.length).toBeGreaterThan(0);
    expect(drives.some((d) => d.recommended)).toBe(true);
    for (const d of drives) {
      expect(d.suggestedPath).toContain('SageSocialData');
    }

    if (process.platform === 'win32') {
      const homeDrive = path.parse(os.homedir()).root.slice(0, 1).toUpperCase();
      expect(buildSuggestedLocalDataPath(homeDrive)).toBe(path.join(os.homedir(), 'SageSocialData'));
      const altDrive = homeDrive === 'C' ? 'D' : 'E';
      expect(buildSuggestedLocalDataPath(altDrive)).toBe(`${altDrive}:\\SageSocialData`);
    }
  });

  it('migrates local account profiles cleanly from one data directory to another while skipping volatile caches', async () => {
    const oldData = path.join(tmpDir, 'old-c-data');
    const newData = path.join(tmpDir, 'new-d-data');

    const profileIdb = path.join(oldData, 'profiles-runtime', 'zalo_01', 'IndexedDB');
    const profileCache = path.join(oldData, 'profiles-runtime', 'zalo_01', 'GPUCache');
    await fs.mkdir(profileIdb, { recursive: true });
    await fs.mkdir(profileCache, { recursive: true });
    await fs.writeFile(path.join(profileIdb, '000001.ldb'), 'chat-history-bytes', 'utf8');
    await fs.writeFile(path.join(profileCache, 'shader.bin'), 'volatile-gpu-cache', 'utf8');

    const vault = new NetworkVaultService({
      localRuntimeRoot: path.join(oldData, 'profiles-runtime'),
      localDownloadFallbackRoot: path.join(oldData, 'downloads'),
      networkRoot: ''
    });

    const mig = await vault.migrateLocalStorageData(oldData, newData);
    expect(mig.copiedFiles).toBe(1);
    expect(mig.totalBytes).toBeGreaterThan(0);

    const migratedContent = await fs.readFile(
      path.join(newData, 'profiles-runtime', 'zalo_01', 'IndexedDB', '000001.ldb'),
      'utf8'
    );
    expect(migratedContent).toBe('chat-history-bytes');

    // Volatile GPUCache should not waste disk space during migration
    await expect(
      fs.access(path.join(newData, 'profiles-runtime', 'zalo_01', 'GPUCache'))
    ).rejects.toThrow();
  });

  it('finishes a move with the files that were locked or changed while the app was closing', async () => {
    const oldData = path.join(tmpDir, 'old');
    const newData = path.join(tmpDir, 'new');
    const oldProfile = path.join(oldData, 'profiles-runtime', 'fb_01');
    const newProfile = path.join(newData, 'profiles-runtime', 'fb_01');
    await fs.mkdir(path.join(oldProfile, 'Network'), { recursive: true });
    await fs.mkdir(path.join(oldProfile, 'IndexedDB'), { recursive: true });
    await fs.mkdir(path.join(oldData, 'media', 'facebook'), { recursive: true });
    await fs.writeFile(path.join(oldProfile, 'IndexedDB', '000001.log'), 'early', 'utf8');
    await fs.writeFile(path.join(oldData, 'media', 'facebook', 'a.jpg'), 'picture', 'utf8');

    const vault = new NetworkVaultService({
      localRuntimeRoot: path.join(oldData, 'profiles-runtime'),
      localDownloadFallbackRoot: path.join(oldData, 'downloads'),
      networkRoot: ''
    });
    expect(await vault.measureLocalData(oldData)).toBe('early'.length + 'picture'.length);
    await vault.migrateLocalStorageData(oldData, newData);
    expect(await fs.readFile(path.join(newData, 'media', 'facebook', 'a.jpg'), 'utf8')).toBe('picture');

    // What the closing app still does: writes the cookies, and swaps one database file for another.
    await fs.writeFile(path.join(oldProfile, 'Network', 'Cookies'), 'login', 'utf8');
    await fs.rm(path.join(oldProfile, 'IndexedDB', '000001.log'));
    await fs.writeFile(path.join(oldProfile, 'IndexedDB', '000002.log'), 'late', 'utf8');

    await vault.finishLocalMove(oldData, newData);
    expect(await fs.readFile(path.join(newProfile, 'Network', 'Cookies'), 'utf8')).toBe('login');
    expect(await fs.readdir(path.join(newProfile, 'IndexedDB'))).toEqual(['000002.log']);
  });

  it('remembers where the data was moved from until the move is finished', async () => {
    const file = path.join(tmpDir, 'boot', 'storage-bootstrap.json');
    await writeStorageBootstrap(file, path.join(tmpDir, 'new'), path.join(tmpDir, 'old'));
    expect(readStorageBootstrapSync(file)?.finishMoveFrom).toBe(path.join(tmpDir, 'old'));
    await writeStorageBootstrap(file, path.join(tmpDir, 'new'));
    expect(readStorageBootstrapSync(file)?.finishMoveFrom).toBeUndefined();
  });
});
