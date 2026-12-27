export type PlatformId = 'zalo' | 'facebook' | 'instagram' | 'linkedin' | 'telegram';

export type ThemeMode = 'dark' | 'light';

export type VaultSyncState = 'synced' | 'syncing' | 'offline' | 'unconfigured' | 'error' | 'conflict';

export type NetworkGateMode = 'checking' | 'connected' | 'startup-blocked' | 'disconnected';

export interface LocalDriveOption {
  letter: string;
  root: string;
  label: string;
  suggestedPath: string;
  freeBytes: number;
  totalBytes: number;
  writable: boolean;
  recommended: boolean;
}

export interface NetworkDriveOption {
  letter: string;
  root: string;
  displayRoot: string;
  isNetwork: boolean;
  writable: boolean;
}

export interface StorageSetupState {
  required: boolean;
  currentDataPath: string;
  reason?: string;
  localDrives: LocalDriveOption[];
  networkDrives: NetworkDriveOption[];
}

export interface ConfigureStorageInput {
  dataStoragePath: string;
  migrateExisting?: boolean;
  networkVaultEnabled?: boolean;
  networkVaultPath?: string;
}

export interface ConfigureStorageResult {
  success: boolean;
  dataStoragePath: string;
  migratedFiles: number;
  migratedBytes: number;
  importedExistingAccounts: number;
  error?: string;
}

export interface NetworkGateState {
  mode: NetworkGateMode;
  networkPath: string;
  reason: string;
  retrying: boolean;
  disconnectedAt?: string;
  lastCheckedAt?: string;
  detectedDrives: NetworkDriveOption[];
}

export interface PlatformVariant {
  id: string;
  label: string;
  url: string;
  description: string;
}

export interface PlatformDefinition {
  id: PlatformId;
  name: string;
  shortName: string;
  defaultUrl: string;
  variants: PlatformVariant[];
  accentHex: string;
  accentRgb: string;
  secondaryRgb: string;
  glowGradient: string;
  /** Keep view live in background (critical for Zalo & Telegram) */
  keepAliveDefault: boolean;
  /** Always prioritize persistent IndexedDB / chat vault syncing */
  chatVaultPriority: boolean;
  /** Hostnames allowed to open in an in-app session-bound popup window */
  allowedPopupHostSuffixes: string[];
}

export interface AccountProxyConfig {
  enabled: boolean;
  rules: string; // e.g. "http://127.0.0.1:8080" or "socks5://127.0.0.1:1080"
  bypassRules?: string;
}

export interface AccountFingerprint {
  userAgent: string;
  chromeMajor: string;
  secChUa: string;
  secChUaFullVersionList: string;
  platform: string;
  createdAt: string;
}

export interface SocialAccount {
  id: string;
  platform: PlatformId;
  name: string;
  variantId: string;
  customUrl?: string;
  accentColor: string;
  keepAlive: boolean;
  zoomFactor: number;
  muted: boolean;
  proxy: AccountProxyConfig;
  fingerprint: AccountFingerprint;
  createdAt: string;
  lastActiveAt: string;
  /** Monotonic revision synced with Network Vault */
  vaultRevision: number;
  lastSyncedAt?: string;
}

export interface AccountRuntimeStatus {
  accountId: string;
  mounted: boolean;
  loading: boolean;
  url: string;
  title: string;
  unreadCount: number;
  canGoBack: boolean;
  canGoForward: boolean;
  syncState: VaultSyncState;
  lastSyncedAt?: string;
  lastSyncError?: string;
  chatDbBytes: number;
  mediaBytes: number;
  hasConflict?: boolean;
  conflictOwner?: string;
  /** True when running real native Zalo.exe instead of browser WebContentsView */
  isNativeApp?: boolean;
  nativePid?: number;
  nativeDetached?: boolean;
  nativeError?: string;
  /** True when an external standalone Zalo.exe is simultaneously logged into the same Zalo UID */
  externalDuplicateZalo?: boolean;
  /** True when Zalo PC has been stuck waiting for mobile sync confirmation >25s (hung control socket) */
  zaloSyncConfirmStalled?: boolean;
}

export interface VaultSnapshotInfo {
  id: string;
  accountId: string;
  createdAt: string;
  sizeBytes: number;
  revision: number;
  machineName: string;
}

export interface VaultStatusSummary {
  enabled: boolean;
  configured: boolean;
  networkPath: string;
  reachable: boolean;
  state: VaultSyncState;
  lastGlobalSyncAt?: string;
  pendingAccounts: string[];
  detectedDrives: NetworkDriveOption[];
  message: string;
}

export interface AppSettings {
  theme: ThemeMode;
  /** Local data directory selected by user (e.g. D:\SageSocialData or C:\Users\<User>\SageSocialData) */
  dataStoragePath: string;
  /** True once user has confirmed their initial storage location */
  storageConfigured: boolean;
  /** Optional Network Drive Vault sync — disabled by default, opt-in via Settings or Setup */
  networkVaultEnabled: boolean;
  networkVaultPath: string;
  autoSyncIntervalMinutes: number;
  maxSnapshotsPerAccount: number;
  saveDownloadsToNetwork: boolean;
  minimizeToTray: boolean;
  hardwareAcceleration: boolean;
  liquidStretchIntensity: 'subtle' | 'fluid' | 'vivid';
  openExternalLinksInBrowser: boolean;
  /** Optional override path to Zalo.exe (auto-detected if empty) */
  zaloExecutablePath: string;
  /** Run real Native Zalo PC directly on the Network Drive (experimental SMB mode) when Network Vault is enabled */
  directNetworkZalo: boolean;
}

export interface ZaloInstallInfo {
  found: boolean;
  executablePath: string;
  versionLabel: string;
}

export interface AppBootstrapState {
  accounts: SocialAccount[];
  settings: AppSettings;
  activePlatform: PlatformId;
  activeAccountId: string | null;
  runtimeStatuses: Record<string, AccountRuntimeStatus>;
  vaultStatus: VaultStatusSummary;
  networkGate: NetworkGateState;
  storageSetup: StorageSetupState;
  zaloInstall: ZaloInstallInfo;
  appVersion: string;
  chromiumVersion: string;
}

export interface CreateAccountInput {
  platform: PlatformId;
  name: string;
  variantId?: string;
  accentColor?: string;
  keepAlive?: boolean;
  proxy?: AccountProxyConfig;
}

export interface UpdateAccountInput {
  id: string;
  name?: string;
  variantId?: string;
  accentColor?: string;
  keepAlive?: boolean;
  muted?: boolean;
  proxy?: AccountProxyConfig;
}

export interface ScreenSourceItem {
  id: string;
  name: string;
  thumbnailDataUrl: string;
  appIconDataUrl?: string;
  kind: 'screen' | 'window';
}

export interface ScreenPickerRequest {
  requestId: string;
  accountId: string;
  accountName: string;
  sources: ScreenSourceItem[];
}

export interface ViewportBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FindResultInfo {
  activeMatchOrdinal: number;
  matches: number;
}

export type AppShortcutAction =
  | { type: 'switch-platform'; index: number }
  | { type: 'cycle-account'; reverse?: boolean }
  | { type: 'new-account' }
  | { type: 'toggle-find' }
  | { type: 'reload'; ignoreCache: boolean }
  | { type: 'open-settings' }
  | { type: 'zoom'; deltaOrReset: number | 'reset' };
