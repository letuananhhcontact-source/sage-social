import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import { accountKind, DESKTOP_APPS, isSyncedAccount } from '@shared/platforms';
import type {
  AppBootstrapState,
  AppSettings,
  ConfigureStorageInput,
  ConfigureStorageResult,
  CreateAccountInput,
  LocalDriveOption,
  NetworkDriveOption,
  NetworkGateState,
  PlatformId,
  SocialAccount,
  StorageSetupState,
  TransferDirection,
  TransferPlan,
  TransferResult,
  UpdateAccountInput,
  VaultStatusSummary,
  ViewportBounds
} from '@shared/types';
import { AppStore } from './services/appStore';
import type { AvatarService } from './services/avatarService';
import type { BrowserSignIn } from './services/browserSignIn';
import type { DesktopAppManager } from './services/desktopAppManager';
import { detectDesktopApps } from './services/desktopApps';
import { NativeZaloManager } from './services/nativeZaloManager';
import {
  detectLocalStorageDrives,
  detectWindowsNetworkDrives
} from './services/networkDrive';
import { NetworkVaultService } from './services/networkVault';
import { SessionManager } from './services/sessionManager';
import type { StorageModeSwitcher } from './services/storageMode';
import type { AccountNotifier } from './services/accountNotifier';
import { getAppHost } from './services/appHost';
import { ViewManager } from './services/viewManager';

export interface IpcContext {
  mainWindow: BrowserWindow;
  store: AppStore;
  vault: NetworkVaultService;
  sessionManager: SessionManager;
  viewManager: ViewManager;
  nativeZaloManager: NativeZaloManager;
  desktopApps: DesktopAppManager;
  avatarService: AvatarService;
  browserSignIn: BrowserSignIn;
  notifier: AccountNotifier;
  activateSelectedAccount: (accountId: string | null) => Promise<void>;
  runBackgroundAccounts: () => Promise<void>;
  getVaultStatus: () => VaultStatusSummary;
  getNetworkGate: () => NetworkGateState;
  getStorageSetup: () => StorageSetupState;
  configureStorage: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
  setNetworkVaultEnabled: (enabled: boolean, vaultPath?: string) => Promise<VaultStatusSummary>;
  reconnectNetwork: () => Promise<NetworkGateState>;
  workWithoutNetwork: () => Promise<NetworkGateState>;
  storageMode: StorageModeSwitcher;
  quitApplication: () => void;
  refreshVaultStatus: (refreshDrives?: boolean) => Promise<VaultStatusSummary>;
  syncAccount: (accountId: string) => Promise<{ success: boolean; error?: string }>;
  syncAllAccounts: () => Promise<VaultStatusSummary>;
  rescheduleAutoSync: () => void;
  resolveScreenPicker: (
    requestId: string,
    selection: { sourceId: string; withAudio: boolean } | null
  ) => void;
}

export function registerIpcHandlers(ctx: IpcContext): void {
  const { mainWindow, store, vault, sessionManager, viewManager, nativeZaloManager, desktopApps } =
    ctx;

  ipcMain.handle('sage:bootstrap', async (): Promise<AppBootstrapState> => {
    const currentVaultStatus = ctx.getVaultStatus();
    const zaloInstall = nativeZaloManager.getInstallInfo().found
      ? nativeZaloManager.getInstallInfo()
      : await nativeZaloManager.detectZaloInstallation();
    return {
      accounts: store.getAccounts(),
      settings: store.getSettings(),
      activePlatform: store.getActivePlatform(),
      activeAccountId: store.getActiveAccountId(),
      runtimeStatuses: viewManager.getAllStatuses(),
      vaultStatus: currentVaultStatus,
      networkGate: ctx.getNetworkGate(),
      storageSetup: ctx.getStorageSetup(),
      transfer: ctx.storageMode.getProgress(),
      systemTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
      zaloInstall,
      appVersion: app.getVersion(),
      chromiumVersion: process.versions.chrome || '134.0.0.0'
    };
  });

  // Window Controls
  ipcMain.handle('sage:win-minimize', () => {
    mainWindow.minimize();
  });

  ipcMain.handle('sage:win-maximize-toggle', () => {
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
    }
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized();
  });

  ipcMain.handle('sage:win-is-maximized', () => mainWindow.isMaximized());

  ipcMain.handle('sage:win-close', () => {
    mainWindow.close();
  });

  ipcMain.handle('sage:quit-app', () => {
    ctx.quitApplication();
  });

  ipcMain.handle('sage:reconnect-network', async (): Promise<NetworkGateState> => {
    return ctx.reconnectNetwork();
  });

  ipcMain.handle('sage:work-without-network', () => ctx.workWithoutNetwork());

  // Moving all data between the Network Drive and this PC
  ipcMain.handle(
    'sage:transfer-plan',
    (_e, direction: TransferDirection, networkPath?: string): Promise<TransferPlan> =>
      ctx.storageMode.plan(direction, networkPath)
  );

  ipcMain.handle(
    'sage:transfer-start',
    (_e, direction: TransferDirection, networkPath?: string): Promise<TransferResult> =>
      ctx.storageMode.run(direction, networkPath)
  );

  ipcMain.handle('sage:transfer-cancel', () => ctx.storageMode.cancel());

  // Local Storage Setup & Relocation (Drive C:, Drive D:, or custom folder)
  ipcMain.handle('sage:detect-local-drives', async (): Promise<LocalDriveOption[]> => {
    return detectLocalStorageDrives();
  });

  ipcMain.handle('sage:browse-local-folder', async (): Promise<string | null> => {
    const current = store.getSettings().dataStoragePath || undefined;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn thư mục lưu dữ liệu Sage Social (Ổ C:, Ổ D: hoặc tùy chỉnh)',
      defaultPath: current,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    'sage:configure-storage',
    async (_e, input: ConfigureStorageInput): Promise<ConfigureStorageResult> => {
      return ctx.configureStorage(input);
    }
  );

  ipcMain.handle('sage:open-data-folder', async () => {
    const dir = store.getSettings().dataStoragePath || store.getDataDir();
    if (!dir) return;
    await shell.openPath(dir);
  });

  // Viewport & Frosted Modal Backdrop
  ipcMain.handle('sage:viewport-bounds', (_e, bounds: ViewportBounds) => {
    viewManager.setViewportBounds(bounds);
    nativeZaloManager.setStageBounds(bounds);
    desktopApps.setStageBounds(bounds);
  });

  ipcMain.handle('sage:overlay-visible', async (_e, visible: boolean) => {
    nativeZaloManager.setOverlayVisible(visible);
    desktopApps.setOverlayVisible(visible);
    return viewManager.setOverlayVisible(visible);
  });

  // Account Navigation & CRUD
  ipcMain.handle(
    'sage:select-account',
    async (_e, platform: PlatformId, accountId: string | null) => {
      await store.setActiveSelection(platform, accountId);
      await ctx.activateSelectedAccount(accountId);
    }
  );

  ipcMain.handle(
    'sage:create-account',
    async (_e, input: CreateAccountInput): Promise<SocialAccount> => {
      const account = await store.createAccount(input);
      if (store.getSettings().networkVaultEnabled) {
        await vault.writeVaultManifest(store.getAccounts()).catch(() => {});
      }
      await ctx.activateSelectedAccount(account.id);
      void ctx.runBackgroundAccounts();
      return account;
    }
  );

  ipcMain.handle(
    'sage:update-account',
    async (_e, input: UpdateAccountInput): Promise<SocialAccount | null> => {
      const prev = store.getAccountById(input.id);
      const prevVariant = prev?.variantId;
      const prevKind = prev && accountKind(prev);
      const prevUrl = prev?.customUrl;
      const updated = await store.updateAccount(input);
      if (!updated) return null;

      await sessionManager.applyProxy(updated.id, updated.proxy);
      viewManager.setAccountMuted(updated.id, updated.muted);
      viewManager.setAccountKeepAlive(updated.id, updated.keepAlive);

      if (prevVariant && prevVariant !== updated.variantId) {
        const kind = accountKind(updated);
        if (kind === 'web' && prevKind === 'web') {
          await viewManager.navigateAccountToVariant(updated);
        } else {
          if (prevKind === 'zalo-pc') await nativeZaloManager.closeAccountInstance(updated.id);
          else if (prevKind === 'desktop-app') await desktopApps.closeAccount(updated.id);
          else await viewManager.destroyAccountView(updated.id);
          viewManager.updateSyncStatus(updated.id, {
            isNativeApp: kind !== 'web',
            mounted: false,
            loading: false,
            unreadCount: 0,
            surfaceColor: undefined,
            surfaceTheme: undefined,
            nativePid: undefined,
            nativeDetached: false,
            nativeError: undefined,
            nativeMissing: false,
            externalDuplicateZalo: false,
            zaloSyncConfirmStalled: false
          });
          if (store.getActiveAccountId() === updated.id) {
            await ctx.activateSelectedAccount(updated.id);
          }
        }
      } else if (prevUrl !== updated.customUrl) {
        await viewManager.navigateAccountToVariant(updated);
      }
      if (updated.keepAlive) void ctx.runBackgroundAccounts();

      if (store.getSettings().networkVaultEnabled) {
        await vault.writeVaultManifest(store.getAccounts()).catch(() => {});
      }
      return updated;
    }
  );

  ipcMain.handle(
    'sage:delete-account',
    async (_e, accountId: string, deleteNetworkData: boolean): Promise<boolean> => {
      await nativeZaloManager.closeAccountInstance(accountId);
      await desktopApps.closeAccount(accountId);
      await viewManager.destroyAccountView(accountId);
      sessionManager.releaseSessionReference(accountId);
      if (store.getSettings().networkVaultEnabled) {
        await vault.releaseProfileLock(accountId);
      }
      await vault.deleteAccountData(
        accountId,
        Boolean(deleteNetworkData && store.getSettings().networkVaultEnabled)
      );
      const deleted = await store.deleteAccount(accountId);
      if (deleted) {
        if (store.getSettings().networkVaultEnabled) {
          await vault.writeVaultManifest(store.getAccounts()).catch(() => {});
        }
        await ctx.activateSelectedAccount(store.getActiveAccountId());
      }
      return deleted;
    }
  );

  ipcMain.handle('sage:do-not-disturb', () => Boolean(getAppHost()?.isDoNotDisturb?.()));
  ipcMain.handle('sage:open-notification-settings', () =>
    shell.openExternal('ms-settings:notifications')
  );
  ipcMain.handle('sage:test-notifications', async (): Promise<number> => {
    const accounts = [...store.getAccounts()];
    for (const account of accounts) {
      await ctx.notifier.sample(account.id);
      // Windows leaves some out when they all come at once.
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    return accounts.length;
  });

  // Active WebView Controls
  ipcMain.handle('sage:reload-active', (_e, ignoreCache: boolean) => {
    viewManager.reloadActive(ignoreCache);
  });

  ipcMain.handle('sage:go-back', () => {
    viewManager.goBackActive();
  });

  ipcMain.handle('sage:go-forward', () => {
    viewManager.goForwardActive();
  });

  ipcMain.handle('sage:zoom-active', (_e, deltaOrReset: number | 'reset') => {
    return viewManager.setZoomActive(deltaOrReset);
  });

  ipcMain.handle(
    'sage:find-in-active',
    (_e, text: string, forward: boolean, findNext: boolean) => {
      viewManager.findInActive(text, forward, findNext);
    }
  );

  ipcMain.handle('sage:stop-find', () => {
    viewManager.stopFindInActive();
  });

  ipcMain.handle('sage:open-devtools', () => {
    viewManager.openDevToolsForActive();
  });

  // Settings
  ipcMain.handle('sage:update-settings', async (_e, patch: Partial<AppSettings>) => {
    const updated = await store.updateSettings(patch);
    if (patch.theme) {
      nativeTheme.themeSource = updated.theme;
    }
    if (typeof patch.maxSnapshotsPerAccount === 'number') {
      vault.setMaxSnapshots(updated.maxSnapshotsPerAccount);
    }
    if (typeof patch.networkVaultEnabled === 'boolean') {
      await ctx.setNetworkVaultEnabled(updated.networkVaultEnabled, updated.networkVaultPath);
    } else if (typeof patch.networkVaultPath === 'string' && updated.networkVaultEnabled) {
      vault.setNetworkRoot(updated.networkVaultPath);
      await ctx.reconnectNetwork();
    }
    if (typeof patch.autoSyncIntervalMinutes === 'number') {
      ctx.rescheduleAutoSync();
    }
    if (typeof patch.zaloExecutablePath === 'string') {
      await nativeZaloManager.detectZaloInstallation(updated.zaloExecutablePath);
    }
    return updated;
  });

  // Optional Network Drive Vault Management
  ipcMain.handle('sage:detect-drives', async (): Promise<NetworkDriveOption[]> => {
    return detectWindowsNetworkDrives();
  });

  ipcMain.handle('sage:browse-network-folder', async (): Promise<string | null> => {
    const current = store.getSettings().networkVaultPath || undefined;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn thư mục trên ổ đĩa Network để đồng bộ dữ liệu chat Zalo & tài khoản',
      defaultPath: current,
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    'sage:set-network-vault-enabled',
    async (_e, enabled: boolean, vaultPath?: string): Promise<VaultStatusSummary> => {
      return ctx.setNetworkVaultEnabled(enabled, vaultPath);
    }
  );

  ipcMain.handle(
    'sage:set-vault-path',
    async (_e, vaultPath: string): Promise<VaultStatusSummary> => {
      const cleaned = vaultPath.trim();
      return ctx.setNetworkVaultEnabled(Boolean(cleaned), cleaned);
    }
  );

  ipcMain.handle('sage:sync-account', async (_e, accountId: string) => {
    return ctx.syncAccount(accountId);
  });

  ipcMain.handle('sage:sync-all', async () => {
    return ctx.syncAllAccounts();
  });

  ipcMain.handle('sage:list-snapshots', async (_e, accountId: string) => {
    if (!store.getSettings().networkVaultEnabled) return [];
    const account = store.getAccountById(accountId);
    if (!account || !isSyncedAccount(account)) return [];
    return vault.listSnapshots(accountId, accountKind(account) === 'zalo-pc');
  });

  ipcMain.handle(
    'sage:restore-snapshot',
    async (_e, accountId: string, snapshotId: string): Promise<boolean> => {
      if (!store.getSettings().networkVaultEnabled) return false;
      const account = store.getAccountById(accountId);
      if (!account || !isSyncedAccount(account)) return false;

      const isNative = accountKind(account) === 'zalo-pc';
      const wasActive = store.getActiveAccountId() === accountId;

      if (isNative) {
        await nativeZaloManager.closeAccountInstance(accountId);
      } else {
        await viewManager.destroyAccountView(accountId);
        sessionManager.releaseSessionReference(accountId);
      }

      const preferDirectNetwork = store.getSettings().directNetworkZalo === true;
      const ok = await vault.restoreSnapshot(account, snapshotId, preferDirectNetwork);
      if (ok) {
        const promotedMeta = await vault.getVaultCurrentMeta(account);
        if (promotedMeta) {
          await store.updateAccountSyncMeta(
            accountId,
            promotedMeta.revision,
            promotedMeta.syncedAt
          );
        }
        if (wasActive) {
          await ctx.activateSelectedAccount(accountId);
        } else if (account.keepAlive) {
          if (isNative) {
            await nativeZaloManager.ensureLaunched(account);
          } else {
            await viewManager.ensureViewMounted(account);
          }
        }
      }
      return ok;
    }
  );

  ipcMain.handle('sage:import-from-vault', async (): Promise<SocialAccount[]> => {
    if (!store.getSettings().networkVaultEnabled) return [];
    const manifest = await vault.readVaultManifest();
    if (!manifest?.accounts?.length) return [];
    const imported = await store.importAccounts(manifest.accounts);
    for (const acc of imported) {
      if (acc.keepAlive) {
        if (nativeZaloManager.isManagedNativeAccount(acc)) {
          await nativeZaloManager.ensureLaunched(acc).catch(() => {});
        } else if (accountKind(acc) === 'web') {
          await viewManager.ensureViewMounted(acc).catch(() => {});
        }
      }
    }
    return imported;
  });

  ipcMain.handle('sage:open-vault-folder', async (_e, subPath?: string) => {
    const root = vault.getNetworkRoot() || store.getSettings().networkVaultPath;
    if (!root) return;
    const target = subPath ? path.join(root, subPath) : root;
    await shell.openPath(target);
  });

  ipcMain.handle(
    'sage:resolve-screen-picker',
    (_e, requestId: string, selection: { sourceId: string; withAudio: boolean } | null) => {
      ctx.resolveScreenPicker(requestId, selection);
    }
  );

  // Windows apps inside the window: Zalo PC, WhatsApp, Telegram and LINE
  ipcMain.handle('sage:app-toggle-detach', async (_e, accountId: string) => {
    const account = store.getAccountById(accountId);
    if (!account) return false;
    return accountKind(account) === 'desktop-app'
      ? desktopApps.toggleDetached(accountId)
      : nativeZaloManager.toggleDetached(accountId);
  });

  ipcMain.handle('sage:app-restart', async (_e, accountId: string) => {
    const account = store.getAccountById(accountId);
    if (!account) return;
    if (accountKind(account) === 'desktop-app') await desktopApps.restartAccount(account);
    else await nativeZaloManager.restartAccount(account);
  });

  ipcMain.handle('sage:detect-desktop-apps', () => detectDesktopApps());

  ipcMain.handle('sage:open-app-download', async (_e, variantId: string) => {
    const app = DESKTOP_APPS[variantId];
    if (app) await shell.openExternal(app.downloadUrl);
  });

  ipcMain.handle('sage:choose-avatar', async (_e, accountId: string): Promise<boolean> => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn ảnh đại diện',
      filters: [{ name: 'Ảnh', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif'] }],
      properties: ['openFile']
    });
    if (result.canceled || result.filePaths.length === 0) return false;
    if (!(await ctx.avatarService.choose(accountId, result.filePaths[0]))) {
      throw new Error('Tệp này không phải ảnh dùng được. Hãy chọn ảnh JPG hoặc PNG.');
    }
    return true;
  });

  ipcMain.handle('sage:browser-sign-in', (_e, accountId: string) =>
    ctx.browserSignIn.start(accountId, false)
  );
  ipcMain.handle('sage:browser-sign-in-finish', () => ctx.browserSignIn.finish());
  ipcMain.handle('sage:browser-sign-in-cancel', () => ctx.browserSignIn.cancel());

  ipcMain.handle('sage:clear-avatar', (_e, accountId: string) => ctx.avatarService.clear(accountId));

  ipcMain.handle('sage:native-zalo-close-external', async () => {
    return nativeZaloManager.closeExternalStandaloneZalo();
  });

  ipcMain.handle('sage:native-zalo-reset', async (_e, accountId: string) => {
    const account = store.getAccountById(accountId);
    if (!account) return;
    await nativeZaloManager.resetAndRelaunchAccount(account);
  });

  ipcMain.handle('sage:browse-zalo-exe', async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Chọn file Zalo.exe của ứng dụng Zalo PC',
      filters: [{ name: 'Zalo Executable', extensions: ['exe'] }],
      properties: ['openFile']
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const picked = result.filePaths[0];
    await store.updateSettings({ zaloExecutablePath: picked });
    await nativeZaloManager.detectZaloInstallation(picked);
    return picked;
  });

  ipcMain.handle('sage:detect-zalo-install', async () => {
    return nativeZaloManager.detectZaloInstallation(store.getSettings().zaloExecutablePath);
  });
}
