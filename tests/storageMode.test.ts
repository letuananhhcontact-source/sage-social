import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocialAccount, TransferProgress } from '@shared/types';
import { AppStore } from '../src/main/services/appStore';
import { listTree } from '../src/main/services/dataTransfer';
import { NetworkVaultService } from '../src/main/services/networkVault';
import { StorageModeSwitcher, type StorageModeDeps } from '../src/main/services/storageMode';

let root: string;
let dataDir: string;
let share: string;
let vault: NetworkVaultService;
let store: AppStore;
let zalo: SocialAccount;
let modes: Array<[boolean, string]>;
let resumed: number;
let progress: TransferProgress[];

const CHAT = path.join('AppData', 'Roaming', 'ZaloData', 'Database', 'chat.db');

async function write(file: string, content: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content);
}

async function names(dir: string): Promise<string[]> {
  return (await listTree(dir)).map((f) => f.relPath.replace(/\\/g, '/')).sort();
}

function makeSwitcher(overrides: Partial<StorageModeDeps> = {}): StorageModeSwitcher {
  const stub = <T,>(value: object): T => value as unknown as T;
  return new StorageModeSwitcher({
    store,
    vault,
    sessionManager: stub({ getExistingSession: () => null, flushSession: async () => {} }),
    viewManager: stub({ destroyAllViewsForShutdown: async () => {} }),
    nativeZaloManager: stub({ closeAllActiveInstances: async () => [] }),
    desktopApps: stub({ closeAll: async () => {} }),
    getDataDir: () => dataDir,
    pauseSync: async () => {},
    applyMode: async (useNetwork, networkPath) => {
      modes.push([useNetwork, networkPath]);
    },
    resumePreviousMode: async () => {
      resumed += 1;
    },
    onProgress: (p) => progress.push(p),
    ...overrides
  });
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-mode-'));
  dataDir = path.join(root, 'pc');
  share = path.join(root, 'share', 'vault');
  await fs.mkdir(dataDir, { recursive: true });
  await fs.mkdir(share, { recursive: true });
  modes = [];
  resumed = 0;
  progress = [];
  store = new AppStore(dataDir, '134.0.6998.179');
  await store.load();
  zalo = await store.createAccount({
    platform: 'zalo',
    name: 'Zalo Kho',
    variantId: 'zalo-native'
  });
  vault = new NetworkVaultService({
    localRuntimeRoot: path.join(dataDir, 'profiles-runtime'),
    localDownloadFallbackRoot: path.join(dataDir, 'download-queue'),
    networkRoot: '',
    maxSnapshots: 2,
    machineName: 'PC-A'
  });
  await write(path.join(vault.getLocalNativeZaloHome(zalo.id), CHAT), 'chat on this PC');
  await write(path.join(dataDir, 'media', 'zalo', 'zalo-kho', '2026-12', 'ảnh.jpg'), 'picture');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('moving all data between this PC and the Network Drive', () => {
  it('moves up, and back down onto an empty PC, without touching the source', async () => {
    const before = await names(dataDir);
    const up = await makeSwitcher().run('to-network', share);
    expect(up).toMatchObject({ success: true, accountsMoved: 1, mediaFiles: 1 });
    expect(modes).toEqual([[true, share]]);
    expect(await names(path.join(share, 'media'))).toEqual(['zalo/zalo-kho/2026-12/ảnh.jpg']);
    expect(await names(dataDir)).toEqual(expect.arrayContaining(before));
    expect(progress.at(-1)?.phase).toBe('done');

    await store.updateSettings({ networkVaultEnabled: true, networkVaultPath: share });
    await fs.rm(vault.getLocalNativeZaloHome(zalo.id), { recursive: true });
    await fs.rm(path.join(dataDir, 'media'), { recursive: true });
    const onShare = await names(path.join(share, 'media'));

    const down = await makeSwitcher().run('to-local');
    expect(down).toMatchObject({ success: true, mediaFiles: 1 });
    expect(modes.at(-1)?.[0]).toBe(false);
    expect(await fs.readFile(path.join(vault.getLocalNativeZaloHome(zalo.id), CHAT), 'utf8')).toBe(
      'chat on this PC'
    );
    expect(await names(path.join(dataDir, 'media'))).toEqual(onShare);
    expect(await names(path.join(share, 'media'))).toEqual(onShare);
  });

  it('keeps the old mode when an account cannot be uploaded', async () => {
    vi.spyOn(vault, 'syncNativeZaloToNetwork').mockResolvedValue({
      success: false,
      conflictOwner: 'PC-B',
      error: 'Tài khoản đang mở trên máy PC-B'
    } as Awaited<ReturnType<NetworkVaultService['syncNativeZaloToNetwork']>>);
    const result = await makeSwitcher().run('to-network', share);
    expect(result.success).toBe(false);
    expect(result.error).toContain('PC-B');
    expect(modes).toEqual([]);
    expect(resumed).toBe(1);
    expect(vault.getNetworkRoot()).toBe('');
  });

  it('keeps the old mode when it is stopped half way', async () => {
    const switcher = makeSwitcher({ pauseSync: async () => switcher.cancel() });
    const result = await switcher.run('to-network', share);
    expect(result).toMatchObject({ success: false, cancelled: true });
    expect(modes).toEqual([]);
    expect(resumed).toBe(1);
    expect(switcher.isRunning()).toBe(false);
  });

  it('does not start when the Network Drive is missing', async () => {
    const file = path.join(root, 'not-a-folder');
    await fs.writeFile(file, '');
    const result = await makeSwitcher().run('to-network', path.join(file, 'vault'));
    expect(result.success).toBe(false);
    expect(modes).toEqual([]);
  });

  it('leaves accounts of installed apps where they are, and says so', async () => {
    const line = await store.createAccount({ platform: 'line', name: 'LINE Kho' });
    await write(path.join(vault.getLocalAppHome(line.id), 'tdata', 'key'), 'sign-in');
    const plan = await makeSwitcher().plan('to-network', share);
    expect(plan.accounts.map((a) => a.id)).toEqual([zalo.id]);
    expect(plan.staying).toEqual(['LINE Kho']);
    expect(await makeSwitcher().run('to-network', share)).toMatchObject({ success: true, accountsMoved: 1 });
    expect((await names(share)).filter((name) => name.includes(line.id))).toEqual([]);
  });
});
