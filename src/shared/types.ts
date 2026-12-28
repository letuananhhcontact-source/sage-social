export type PlatformId =
  | 'zalo'
  | 'facebook'
  | 'instagram'
  | 'linkedin'
  | 'telegram'
  | 'whatsapp'
  | 'line'
  | 'x'
  | 'tiktok'
  | 'threads'
  | 'discord'
  | 'web';

export type ThemeMode = 'dark' | 'light' | 'system';

export type ResolvedTheme = 'dark' | 'light';

export type VaultSyncState = 'synced' | 'syncing' | 'offline' | 'unconfigured' | 'error' | 'conflict';

export type NetworkGateMode = 'checking' | 'connected' | 'startup-blocked' | 'disconnected';

export type NetworkLinkState = 'online' | 'unstable' | 'offline';

/** Live health of the Network Drive while the app is in use. */
export interface NetworkLinkInfo {
  state: NetworkLinkState;
  since?: string;
  lastOkAt?: string;
  nextRetryAt?: string;
  attempt: number;
  reason?: string;
  /** The drive letter is missing, so the app talks to \\server\share directly. */
  viaUnc?: boolean;
}

/** `to-local`: Network -> this PC, then stop using the drive. `to-network`: the reverse. */
export type TransferDirection = 'to-local' | 'to-network';

export type TransferPhase =
  | 'preparing'
  | 'accounts'
  | 'media'
  | 'finishing'
  | 'done'
  | 'cancelled'
  | 'failed';

export interface TransferAccountPlan {
  id: string;
  name: string;
  platform: PlatformId;
  bytes: number;
  /** The destination already holds the newest copy. */
  upToDate: boolean;
  /** Moving to the Network Drive: that PC uploaded a newer copy, which the move puts in history. */
  newerCopyFrom?: string;
}

export interface TransferPlan {
  direction: TransferDirection;
  ok: boolean;
  error?: string;
  sourcePath: string;
  targetPath: string;
  accounts: TransferAccountPlan[];
  /** Names of accounts that run in an app with its own data, which stays where it is. */
  staying: string[];
  mediaFiles: number;
  mediaBytes: number;
  totalBytes: number;
  freeBytes: number;
}

export interface TransferProgress {
  direction: TransferDirection;
  phase: TransferPhase;
  label: string;
  detail?: string;
  /** 0..1 */
  ratio: number;
  waitingForNetwork?: boolean;
  startedAt: string;
}

export interface TransferResult {
  success: boolean;
  cancelled?: boolean;
  direction: TransferDirection;
  error?: string;
  accountsMoved: number;
  mediaFiles: number;
  copiedBytes: number;
  /** Where the untouched original still is. */
  sourcePath: string;
  targetPath: string;
}

/** Accounts found in the data folder of the earlier "Prism Social" app. */
export interface LegacyDataInfo {
  dataPath: string;
  accountCount: number;
  networkVaultPath: string;
  /** The old app is still running on this folder. */
  inUse: boolean;
}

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
  legacyData?: LegacyDataInfo;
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
  /** The app is restarting so Chromium picks up the new data folder. */
  restarting?: boolean;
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
  /** The site a `web` account opens. */
  customUrl?: string;
  accentColor: string;
  /** Profile picture of the signed-in user as a small `data:` image (the site's icon for `web`). */
  avatar?: string;
  /** Where `avatar` came from, without the parts of the link that change by themselves. */
  /** `manual` when the user chose the picture. */
  avatarKey?: string;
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

/** Signing in to an account through Chrome or Edge, while that is going on. */
export interface BrowserSignInState {
  accountId: string;
  accountName: string;
  siteName: string;
  browserName: string;
  phase: 'opening' | 'waiting' | 'finishing';
  /** Started because Google was asked to sign in, not by the person's own choice. */
  askedByGoogle: boolean;
  /** Whether the app notices by itself that someone has signed in. */
  detectsSignIn: boolean;
  message?: string;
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
  /** True when the account runs in a real Windows app instead of a page. */
  isNativeApp?: boolean;
  nativePid?: number;
  nativeDetached?: boolean;
  nativeError?: string;
  /** The app this account needs is not installed on this PC. */
  nativeMissing?: boolean;
  /** True when an external standalone Zalo.exe is simultaneously logged into the same Zalo UID */
  externalDuplicateZalo?: boolean;
  /** True when Zalo PC has been stuck waiting for mobile sync confirmation >25s (hung control socket) */
  zaloSyncConfirmStalled?: boolean;
  /** Why the account view could not be opened (e.g. its data did not download completely). */
  mountError?: string;
  /** Background colour of the page the account is showing, sampled from the live view. */
  surfaceColor?: string;
  /** Whether the account window itself is currently light or dark. */
  surfaceTheme?: ResolvedTheme;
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
  link?: NetworkLinkInfo;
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
  /** \\server\share form of `networkVaultPath`, used when Windows has dropped the drive letter */
  networkVaultUncPath: string;
  autoSyncIntervalMinutes: number;
  maxSnapshotsPerAccount: number;
  saveDownloadsToNetwork: boolean;
  minimizeToTray: boolean;
  hardwareAcceleration: boolean;
  /** How springy moving glass is. `off` also stops the app's other animations. */
  liquidStretchIntensity: 'off' | 'subtle' | 'fluid' | 'vivid';
  /** Tint the app frame with the colour of the account window being shown */
  matchAccountSurface: boolean;
  /** Replace glass with solid surfaces (lighter on the GPU, easier to read) */
  reduceTransparency: boolean;
  sidebarCollapsed: boolean;
  openExternalLinksInBrowser: boolean;
  /** Show new messages in the app's own pop-ups while Windows is in Do Not Disturb. */
  alertsInDoNotDisturb: boolean;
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
  transfer: TransferProgress | null;
  systemTheme: ResolvedTheme;
  zaloInstall: ZaloInstallInfo;
  appVersion: string;
  chromiumVersion: string;
}

export interface CreateAccountInput {
  platform: PlatformId;
  name: string;
  variantId?: string;
  customUrl?: string;
  accentColor?: string;
  keepAlive?: boolean;
  proxy?: AccountProxyConfig;
}

export interface UpdateAccountInput {
  id: string;
  name?: string;
  variantId?: string;
  customUrl?: string;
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
