import { contextBridge, ipcRenderer } from 'electron';
import type {
  AccountRuntimeStatus,
  AppBootstrapState,
  AppSettings,
  AppShortcutAction,
  ConfigureStorageInput,
  ConfigureStorageResult,
  CreateAccountInput,
  FindResultInfo,
  LocalDriveOption,
  NetworkDriveOption,
  NetworkGateState,
  PlatformId,
  ResolvedTheme,
  BrowserSignInState,
  ScreenPickerRequest,
  SocialAccount,
  StorageSetupState,
  TransferDirection,
  TransferPlan,
  TransferProgress,
  TransferResult,
  UpdateAccountInput,
  VaultSnapshotInfo,
  VaultStatusSummary,
  ViewportBounds
} from '@shared/types';

export interface SageApi {
  bootstrap: () => Promise<AppBootstrapState>;
  // Window chrome controls
  windowMinimize: () => Promise<void>;
  windowMaximizeToggle: () => Promise<boolean>;
  windowClose: () => Promise<void>;
  quitApp: () => Promise<void>;
  isWindowMaximized: () => Promise<boolean>;
  // Local Storage Setup & Relocation (Drive C: / D: / Custom)
  detectLocalDrives: () => Promise<LocalDriveOption[]>;
  browseLocalFolder: () => Promise<string | null>;
  configureStorage: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
  openDataFolder: () => Promise<void>;
  // Viewport & frosted backdrop control
  setViewportBounds: (bounds: ViewportBounds) => Promise<void>;
  setOverlayVisible: (visible: boolean) => Promise<string | null>;
  // Accounts & Navigation
  selectPlatformAndAccount: (platform: PlatformId, accountId: string | null) => Promise<void>;
  createAccount: (input: CreateAccountInput) => Promise<SocialAccount>;
  updateAccount: (input: UpdateAccountInput) => Promise<SocialAccount | null>;
  deleteAccount: (accountId: string, deleteNetworkData: boolean) => Promise<boolean>;
  reloadActive: (ignoreCache?: boolean) => Promise<void>;
  goBackActive: () => Promise<void>;
  goForwardActive: () => Promise<void>;
  setZoomActive: (deltaOrReset: number | 'reset') => Promise<number>;
  findInActive: (text: string, forward?: boolean, findNext?: boolean) => Promise<void>;
  stopFindInActive: () => Promise<void>;
  openDevToolsActive: () => Promise<void>;
  // Settings
  updateSettings: (patch: Partial<AppSettings>) => Promise<AppSettings>;
  // Optional Network Drive Vault
  detectNetworkDrives: () => Promise<NetworkDriveOption[]>;
  browseNetworkFolder: () => Promise<string | null>;
  setNetworkVaultEnabled: (enabled: boolean, vaultPath?: string) => Promise<VaultStatusSummary>;
  setNetworkVaultPath: (vaultPath: string) => Promise<VaultStatusSummary>;
  reconnectNetwork: () => Promise<NetworkGateState>;
  workWithoutNetwork: () => Promise<NetworkGateState>;
  // Move all data between the Network Drive and this PC
  planTransfer: (direction: TransferDirection, networkPath?: string) => Promise<TransferPlan>;
  startTransfer: (direction: TransferDirection, networkPath?: string) => Promise<TransferResult>;
  cancelTransfer: () => Promise<void>;
  onTransferProgress: (cb: (progress: TransferProgress) => void) => () => void;
  onSystemTheme: (cb: (theme: ResolvedTheme) => void) => () => void;
  syncAccountNow: (accountId: string) => Promise<{ success: boolean; error?: string }>;
  syncAllNow: () => Promise<VaultStatusSummary>;
  listAccountSnapshots: (accountId: string) => Promise<VaultSnapshotInfo[]>;
  restoreAccountSnapshot: (accountId: string, snapshotId: string) => Promise<boolean>;
  importAccountsFromVault: () => Promise<SocialAccount[]>;
  openVaultFolder: (subPath?: string) => Promise<void>;
  // Screen Share Picker
  resolveScreenPicker: (
    requestId: string,
    selection: { sourceId: string; withAudio: boolean } | null
  ) => Promise<void>;
  // Windows apps inside the window: Zalo PC, WhatsApp, Telegram and LINE
  toggleAppDetach: (accountId: string) => Promise<boolean>;
  restartApp: (accountId: string) => Promise<void>;
  /** Which apps are installed on this PC, by variant. */
  detectDesktopApps: () => Promise<Record<string, boolean>>;
  /** Opens the app's official download page in the browser. */
  openAppDownload: (variantId: string) => Promise<void>;
  /** Asks for a picture on this PC. Resolves to false when nothing was picked. */
  chooseAvatar: (accountId: string) => Promise<boolean>;
  clearAvatar: (accountId: string) => Promise<void>;
  /** Opens Chrome or Edge to sign this account in; progress comes with `onBrowserSignIn`. */
  startBrowserSignIn: (accountId: string) => Promise<void>;
  /** Shows one sample notification for each account. Returns how many. */
  testNotifications: () => Promise<number>;
  /** Windows keeps notifications off the screen right now. */
  isDoNotDisturb: () => Promise<boolean>;
  openNotificationSettings: () => Promise<void>;
  finishBrowserSignIn: () => Promise<void>;
  cancelBrowserSignIn: () => Promise<void>;
  closeExternalStandaloneZalo: () => Promise<number>;
  resetNativeZaloProfile: (accountId: string) => Promise<void>;
  browseZaloExecutable: () => Promise<string | null>;
  detectZaloInstall: () => Promise<import('@shared/types').ZaloInstallInfo>;
  // Real-time Main -> Renderer events
  onAccountStatus: (cb: (status: AccountRuntimeStatus) => void) => () => void;
  onAccountsChanged: (cb: (accounts: SocialAccount[]) => void) => () => void;
  onSettingsChanged: (cb: (settings: AppSettings) => void) => () => void;
  onStorageSetup: (cb: (state: StorageSetupState) => void) => () => void;
  onVaultStatus: (cb: (summary: VaultStatusSummary) => void) => () => void;
  onNetworkGate: (cb: (state: NetworkGateState) => void) => () => void;
  onFindResult: (cb: (result: FindResultInfo) => void) => () => void;
  onWindowMaximizedChange: (cb: (maximized: boolean) => void) => () => void;
  onScreenPickerRequest: (cb: (req: ScreenPickerRequest) => void) => () => void;
  onShutdownSyncProgress: (cb: (message: string) => void) => () => void;
  onShortcut: (cb: (action: AppShortcutAction) => void) => () => void;
  onSelectAccount: (cb: (accountId: string) => void) => () => void;
  onBrowserSignIn: (cb: (state: BrowserSignInState | null) => void) => () => void;
  onToast: (cb: (toast: { kind: 'info' | 'success' | 'warning'; text: string }) => void) => () => void;
}

const sageApi: SageApi = {
  bootstrap: () => ipcRenderer.invoke('sage:bootstrap'),
  windowMinimize: () => ipcRenderer.invoke('sage:win-minimize'),
  windowMaximizeToggle: () => ipcRenderer.invoke('sage:win-maximize-toggle'),
  windowClose: () => ipcRenderer.invoke('sage:win-close'),
  quitApp: () => ipcRenderer.invoke('sage:quit-app'),
  isWindowMaximized: () => ipcRenderer.invoke('sage:win-is-maximized'),
  detectLocalDrives: () => ipcRenderer.invoke('sage:detect-local-drives'),
  browseLocalFolder: () => ipcRenderer.invoke('sage:browse-local-folder'),
  configureStorage: (input) => ipcRenderer.invoke('sage:configure-storage', input),
  openDataFolder: () => ipcRenderer.invoke('sage:open-data-folder'),
  setViewportBounds: (bounds) => ipcRenderer.invoke('sage:viewport-bounds', bounds),
  setOverlayVisible: (visible) => ipcRenderer.invoke('sage:overlay-visible', visible),
  selectPlatformAndAccount: (platform, accountId) =>
    ipcRenderer.invoke('sage:select-account', platform, accountId),
  createAccount: (input) => ipcRenderer.invoke('sage:create-account', input),
  updateAccount: (input) => ipcRenderer.invoke('sage:update-account', input),
  deleteAccount: (accountId, deleteNetworkData) =>
    ipcRenderer.invoke('sage:delete-account', accountId, deleteNetworkData),
  reloadActive: (ignoreCache = false) => ipcRenderer.invoke('sage:reload-active', ignoreCache),
  goBackActive: () => ipcRenderer.invoke('sage:go-back'),
  goForwardActive: () => ipcRenderer.invoke('sage:go-forward'),
  setZoomActive: (deltaOrReset) => ipcRenderer.invoke('sage:zoom-active', deltaOrReset),
  findInActive: (text, forward = true, findNext = false) =>
    ipcRenderer.invoke('sage:find-in-active', text, forward, findNext),
  stopFindInActive: () => ipcRenderer.invoke('sage:stop-find'),
  openDevToolsActive: () => ipcRenderer.invoke('sage:open-devtools'),
  updateSettings: (patch) => ipcRenderer.invoke('sage:update-settings', patch),
  detectNetworkDrives: () => ipcRenderer.invoke('sage:detect-drives'),
  browseNetworkFolder: () => ipcRenderer.invoke('sage:browse-network-folder'),
  setNetworkVaultEnabled: (enabled, vaultPath) =>
    ipcRenderer.invoke('sage:set-network-vault-enabled', enabled, vaultPath),
  setNetworkVaultPath: (vaultPath) => ipcRenderer.invoke('sage:set-vault-path', vaultPath),
  reconnectNetwork: () => ipcRenderer.invoke('sage:reconnect-network'),
  workWithoutNetwork: () => ipcRenderer.invoke('sage:work-without-network'),
  planTransfer: (direction, networkPath) =>
    ipcRenderer.invoke('sage:transfer-plan', direction, networkPath),
  startTransfer: (direction, networkPath) =>
    ipcRenderer.invoke('sage:transfer-start', direction, networkPath),
  cancelTransfer: () => ipcRenderer.invoke('sage:transfer-cancel'),
  onTransferProgress: (cb) => subscribe('sage:event-transfer', cb),
  onSystemTheme: (cb) => subscribe('sage:event-system-theme', cb),
  syncAccountNow: (accountId) => ipcRenderer.invoke('sage:sync-account', accountId),
  syncAllNow: () => ipcRenderer.invoke('sage:sync-all'),
  listAccountSnapshots: (accountId) => ipcRenderer.invoke('sage:list-snapshots', accountId),
  restoreAccountSnapshot: (accountId, snapshotId) =>
    ipcRenderer.invoke('sage:restore-snapshot', accountId, snapshotId),
  importAccountsFromVault: () => ipcRenderer.invoke('sage:import-from-vault'),
  openVaultFolder: (subPath) => ipcRenderer.invoke('sage:open-vault-folder', subPath),
  resolveScreenPicker: (requestId, selection) =>
    ipcRenderer.invoke('sage:resolve-screen-picker', requestId, selection),
  toggleAppDetach: (accountId) => ipcRenderer.invoke('sage:app-toggle-detach', accountId),
  restartApp: (accountId) => ipcRenderer.invoke('sage:app-restart', accountId),
  detectDesktopApps: () => ipcRenderer.invoke('sage:detect-desktop-apps'),
  openAppDownload: (variantId) => ipcRenderer.invoke('sage:open-app-download', variantId),
  chooseAvatar: (accountId) => ipcRenderer.invoke('sage:choose-avatar', accountId),
  clearAvatar: (accountId) => ipcRenderer.invoke('sage:clear-avatar', accountId),
  startBrowserSignIn: (accountId) => ipcRenderer.invoke('sage:browser-sign-in', accountId),
  testNotifications: () => ipcRenderer.invoke('sage:test-notifications'),
  isDoNotDisturb: () => ipcRenderer.invoke('sage:do-not-disturb'),
  openNotificationSettings: () => ipcRenderer.invoke('sage:open-notification-settings'),
  finishBrowserSignIn: () => ipcRenderer.invoke('sage:browser-sign-in-finish'),
  cancelBrowserSignIn: () => ipcRenderer.invoke('sage:browser-sign-in-cancel'),
  closeExternalStandaloneZalo: () =>
    ipcRenderer.invoke('sage:native-zalo-close-external'),
  resetNativeZaloProfile: (accountId) =>
    ipcRenderer.invoke('sage:native-zalo-reset', accountId),
  browseZaloExecutable: () => ipcRenderer.invoke('sage:browse-zalo-exe'),
  detectZaloInstall: () => ipcRenderer.invoke('sage:detect-zalo-install'),
  onAccountStatus: (cb) => subscribe('sage:event-account-status', cb),
  onAccountsChanged: (cb) => subscribe('sage:event-accounts', cb),
  onSettingsChanged: (cb) => subscribe('sage:event-settings', cb),
  onStorageSetup: (cb) => subscribe('sage:event-storage-setup', cb),
  onVaultStatus: (cb) => subscribe('sage:event-vault-status', cb),
  onNetworkGate: (cb) => subscribe('sage:event-network-gate', cb),
  onFindResult: (cb) => subscribe('sage:event-find-result', cb),
  onWindowMaximizedChange: (cb) => subscribe('sage:event-window-maximized', cb),
  onScreenPickerRequest: (cb) => subscribe('sage:event-screen-picker', cb),
  onShutdownSyncProgress: (cb) => subscribe('sage:event-shutdown-progress', cb),
  onShortcut: (cb) => subscribe('sage:event-shortcut', cb),
  onSelectAccount: (cb) => subscribe('sage:event-select-account', cb),
  onBrowserSignIn: (cb) => subscribe('sage:event-browser-sign-in', cb),
  onToast: (cb) => subscribe('sage:event-toast', cb)
};

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('sageApi', sageApi);
