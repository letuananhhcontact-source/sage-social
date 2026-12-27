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
  ScreenPickerRequest,
  SocialAccount,
  StorageSetupState,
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
  // Native Zalo PC App controls
  toggleNativeZaloDetach: (accountId: string) => Promise<boolean>;
  restartNativeZalo: (accountId: string) => Promise<void>;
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
  syncAccountNow: (accountId) => ipcRenderer.invoke('sage:sync-account', accountId),
  syncAllNow: () => ipcRenderer.invoke('sage:sync-all'),
  listAccountSnapshots: (accountId) => ipcRenderer.invoke('sage:list-snapshots', accountId),
  restoreAccountSnapshot: (accountId, snapshotId) =>
    ipcRenderer.invoke('sage:restore-snapshot', accountId, snapshotId),
  importAccountsFromVault: () => ipcRenderer.invoke('sage:import-from-vault'),
  openVaultFolder: (subPath) => ipcRenderer.invoke('sage:open-vault-folder', subPath),
  resolveScreenPicker: (requestId, selection) =>
    ipcRenderer.invoke('sage:resolve-screen-picker', requestId, selection),
  toggleNativeZaloDetach: (accountId) =>
    ipcRenderer.invoke('sage:native-zalo-toggle-detach', accountId),
  restartNativeZalo: (accountId) =>
    ipcRenderer.invoke('sage:native-zalo-restart', accountId),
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
  onToast: (cb) => subscribe('sage:event-toast', cb)
};

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('sageApi', sageApi);
