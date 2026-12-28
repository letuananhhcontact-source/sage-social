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

  it('opens the accounts of an earlier Prism Social folder, still on its Network Drive', async () => {
    const legacyPath = path.join(tmpDir, 'prism-social-config.json');
    const donor = new AppStore(path.join(tmpDir, 'donor'), '134.0.6998.179');
    await donor.load();
    const account = await donor.createAccount({
      platform: 'zalo',
      name: 'Zalo Cũ',
      variantId: 'zalo-native'
    });
    const legacy = JSON.stringify({
      accounts: [account],
      settings: { theme: 'light', networkVaultPath: 'Z:\\PrismSocialVault', autoSyncIntervalMinutes: 5 }
    });
    await fs.writeFile(legacyPath, legacy, 'utf8');

    const store = new AppStore(tmpDir, '134.0.6998.179');
    await store.load();
    expect(store.getAccounts().map((a) => [a.id, a.name])).toEqual([[account.id, 'Zalo Cũ']]);
    expect(store.getSettings()).toMatchObject({
      theme: 'light',
      networkVaultEnabled: true,
      networkVaultPath: 'Z:\\PrismSocialVault'
    });
    expect(await fs.readFile(legacyPath, 'utf8')).toBe(legacy);
  });

  it('moves the first WhatsApp account from the website to the app, once', async () => {
    const account = (id: string, variantId: string): object => ({ id, platform: 'whatsapp', name: id, variantId });
    const write = (schemaVersion: number): Promise<void> =>
      fs.writeFile(
        path.join(tmpDir, CONFIG_FILE_NAME),
        JSON.stringify({ schemaVersion, accounts: [account('a', 'wa-web'), account('b', 'wa-web')] })
      );
    const variants = (store: AppStore): string[] => store.getAccounts().map((a) => a.variantId);

    await write(2);
    const store = new AppStore(tmpDir, '134.0.6998.179');
    await store.load();
    expect((await store.upgradeAccounts(true))?.id).toBe('a');
    expect(variants(store)).toEqual(['wa-app', 'wa-web']);

    // Going back to the website afterwards is the user's choice, and stays.
    await store.updateAccount({ id: 'a', variantId: 'wa-web' });
    const reopened = new AppStore(tmpDir, '134.0.6998.179');
    await reopened.load();
    expect(await reopened.upgradeAccounts(true)).toBeNull();
    expect(variants(reopened)).toEqual(['wa-web', 'wa-web']);

    await write(2);
    const withoutApp = new AppStore(tmpDir, '134.0.6998.179');
    await withoutApp.load();
    expect(await withoutApp.upgradeAccounts(false)).toBeNull();
    expect(variants(withoutApp)).toEqual(['wa-web', 'wa-web']);
  });

  it('lets every account run in the background once, so that all of them can notify', async () => {
    const accounts = [
      { id: 'x', platform: 'x', name: 'X', variantId: 'x-home', keepAlive: false },
      { id: 'w', platform: 'whatsapp', name: 'W', variantId: 'wa-web', keepAlive: true }
    ];
    await fs.writeFile(
      path.join(tmpDir, CONFIG_FILE_NAME),
      JSON.stringify({ schemaVersion: 3, accounts })
    );
    const running = (store: AppStore): boolean[] => store.getAccounts().map((a) => a.keepAlive);

    const store = new AppStore(tmpDir, '134.0.6998.179');
    await store.load();
    // This one already chose between the website and the app.
    expect(await store.upgradeAccounts(true)).toBeNull();
    expect(running(store)).toEqual([true, true]);
    expect(store.getAccountById('w')?.variantId).toBe('wa-web');

    await store.updateAccount({ id: 'x', keepAlive: false });
    const reopened = new AppStore(tmpDir, '134.0.6998.179');
    await reopened.load();
    await reopened.upgradeAccounts(true);
    expect(running(reopened)).toEqual([false, true]);
  });

  it('refuses a second account in an app that keeps only one, changing nothing', async () => {
    const store = new AppStore(tmpDir, '134.0.6998.179');
    await store.load();
    const first = await store.createAccount({ platform: 'whatsapp', name: 'Kho' });
    expect(first.variantId).toBe('wa-app');
    await expect(store.createAccount({ platform: 'whatsapp', name: 'Shop' })).rejects.toThrow(/Kho/);
    const second = await store.createAccount({ platform: 'whatsapp', name: 'Shop', variantId: 'wa-web' });
    await expect(
      store.updateAccount({ id: second.id, name: 'Khác', variantId: 'wa-app' })
    ).rejects.toThrow(/WhatsApp/);
    expect(store.getAccountById(second.id)).toMatchObject({ name: 'Shop', variantId: 'wa-web' });

    // From another PC's list the account still arrives, as a page.
    const [imported] = await store.importAccounts([{ ...first, id: 'whatsapp_other' }]);
    expect(imported.variantId).toBe('wa-web');
  });
});
