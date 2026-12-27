import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppStore, CONFIG_FILE_NAME } from '../src/main/services/appStore';

describe('AppStore', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-store-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('defaults to local storage with optional Network Vault disabled', async () => {
    const store = new AppStore(tmpDir, '134.0.6998.179');
    await store.load();
    const settings = store.getSettings();
    expect(settings.networkVaultEnabled).toBe(false);
    expect(settings.storageConfigured).toBe(false);
    expect(settings.networkVaultPath).toBe('');
  });

  it('recovers writeQueue cleanly after a transient persist error', async () => {
    const store = new AppStore(tmpDir, '134.0.6998.179');
    await store.load();

    const configPath = path.join(tmpDir, CONFIG_FILE_NAME);
    // Force a transient failure by replacing configPath with a non-empty directory so rename() rejects
    await fs.unlink(configPath);
    await fs.mkdir(path.join(configPath, 'blocker'), { recursive: true });

    await expect(
      store.updateSettings({ autoSyncIntervalMinutes: 10 })
    ).rejects.toThrow();

    // Remove transient obstacle; subsequent persists MUST succeed instead of staying poisoned
    await fs.rm(configPath, { recursive: true, force: true });
    const created = await store.createAccount({
      platform: 'zalo',
      name: 'Zalo Recovery Test',
      variantId: 'zalo-web'
    });
    expect(created.name).toBe('Zalo Recovery Test');

    const raw = JSON.parse(await fs.readFile(configPath, 'utf8'));
    expect(raw.accounts).toHaveLength(1);
    expect(raw.accounts[0].name).toBe('Zalo Recovery Test');
    expect(raw.settings.autoSyncIntervalMinutes).toBe(10);
  });

  it('relocates config to a new folder and adopts pre-existing accounts on first setup', async () => {
    const dirA = path.join(tmpDir, 'drive-c-data');
    const dirB = path.join(tmpDir, 'drive-d-data');
    await fs.mkdir(dirA, { recursive: true });
    await fs.mkdir(dirB, { recursive: true });

    const storeA = new AppStore(dirA, '134.0.6998.179');
    await storeA.load();
    await storeA.createAccount({ platform: 'telegram', name: 'Telegram Work' });

    // Relocate active store from dirA -> dirB (e.g. changing C: -> D: in Settings)
    await storeA.relocate(dirB, {
      adoptExistingIfPresent: false,
      overrideSettings: { dataStoragePath: dirB, storageConfigured: true }
    });
    expect(storeA.getDataDir()).toBe(dirB);
    const savedInB = JSON.parse(await fs.readFile(path.join(dirB, CONFIG_FILE_NAME), 'utf8'));
    expect(savedInB.accounts).toHaveLength(1);
    expect(savedInB.accounts[0].name).toBe('Telegram Work');
    expect(savedInB.settings.dataStoragePath).toBe(dirB);

    // Fresh store adopting pre-existing dirB on first launch must preserve existing accounts
    const freshBootstrapDir = path.join(tmpDir, 'fresh-bootstrap');
    await fs.mkdir(freshBootstrapDir, { recursive: true });
    const freshStore = new AppStore(freshBootstrapDir, '134.0.6998.179');
    await freshStore.load();
    const { adoptedExistingAccounts } = await freshStore.relocate(dirB, {
      adoptExistingIfPresent: true,
      overrideSettings: { dataStoragePath: dirB, storageConfigured: true }
    });
    expect(adoptedExistingAccounts).toBe(1);
    expect(freshStore.getAccounts()).toHaveLength(1);
    expect(freshStore.getAccounts()[0].name).toBe('Telegram Work');
  });
});
