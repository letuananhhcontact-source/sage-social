import path from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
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
  UpdateAccountInput,
  VaultStatusSummary,
  ViewportBounds
} from '@shared/types';
import { AppStore } from './services/appStore';
import { NativeZaloManager } from './services/nativeZaloManager';
import {
  detectLocalStorageDrives,
  detectWindowsNetworkDrives
} from './services/networkDrive';
import { NetworkVaultService } from './services/networkVault';
import { SessionManager } from './services/sessionManager';
import { ViewManager } from './services/viewManager';

export interface IpcContext {
  mainWindow: BrowserWindow;
  store: AppStore;
  vault: NetworkVaultService;
  sessionManager: SessionManager;
  viewManager: ViewManager;
  nativeZaloManager: NativeZaloManager;
  activateSelectedAccount: (accountId: string | null) => Promise<void>;
  getVaultStatus: () => VaultStatusSummary;
  getNetworkGate: () => NetworkGateState;
  getStorageSetup: () => StorageSetupState;
  configureStorage: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
  setNetworkVaultEnabled: (enabled: boolean, vaultPath?: string) => Promise<VaultStatusSummary>;
  reconnectNetwork: () => Promise<NetworkGateState>;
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
  const { mainWindow, store, vault, sessionManager, viewManager, nativeZaloManager } = ctx;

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
  });

  ipcMain.handle('sage:overlay-visible', async (_e, visible: boolean) => {
    nativeZaloManager.setOverlayVisible(visible);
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
      return account;
    }
  );

  ipcMain.handle(
    'sage:update-account',
    async (_e, input: UpdateAccountInput): Promise<SocialAccount | null> => {
      const prev = store.getAccountById(input.id);
      const prevVariant = prev?.variantId;
      const updated = await store.updateAccount(input);
      if (!updated) return null;

      await sessionManager.applyProxy(updated.id, updated.proxy);
      viewManager.setAccountMuted(updated.id, updated.muted);
      viewManager.setAccountKeepAlive(updated.id, updated.keepAlive);

      if (prevVariant && prevVariant !== updated.variantId) {
        const wasNative = updated.platform === 'zalo' && prevVariant === 'zalo-native';
        const isNowNative = updated.platform === 'zalo' && updated.variantId === 'zalo-native';
        if (wasNative && !isNowNative) {
          await nativeZaloManager.closeAccountInstance(updated.id);
          viewManager.updateSyncStatus(updated.id, {
            isNativeApp: false,
            nativePid: undefined,
            nativeDetached: false,
            nativeError: undefined,
            externalDuplicateZalo: false,
            zaloSyncConfirmStalled: false
          });
          if (store.getActiveAccountId() === updated.id) {
            await ctx.activateSelectedAccount(updated.id);
          }
        } else if (!wasNative && isNowNative) {
          await viewManager.destroyAccountView(updated.id);
          viewManager.updateSyncStatus(updated.id, { isNativeApp: true });
          if (store.getActiveAccountId() === updated.id) {
            await ctx.activateSelectedAccount(updated.id);
          }
        } else {
          await viewManager.navigateAccountToVariant(updated);
        }
      }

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
    if (patch.theme === 'dark' || patch.theme === 'light') {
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
    const isNative = Boolean(account && account.platform === 'zalo' && account.variantId === 'zalo-native');
    return vault.listSnapshots(accountId, isNative);
  });

  ipcMain.handle(
    'sage:restore-snapshot',
    async (_e, accountId: string, snapshotId: string): Promise<boolean> => {
      if (!store.getSettings().networkVaultEnabled) return false;
      const account = store.getAccountById(accountId);
      if (!account) return false;

      const isNative = account.platform === 'zalo' && account.variantId === 'zalo-native';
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
        } else {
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

  // Native Zalo PC App Controls
  ipcMain.handle('sage:native-zalo-toggle-detach', async (_e, accountId: string) => {
    return nativeZaloManager.toggleDetached(accountId);
  });

  ipcMain.handle('sage:native-zalo-restart', async (_e, accountId: string) => {
    const account = store.getAccountById(accountId);
    if (!account) return;
    await nativeZaloManager.restartAccount(account);
  });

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
