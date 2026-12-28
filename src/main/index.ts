import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  Tray
} from 'electron';
import { accountKind, isSyncedAccount } from '@shared/platforms';
import type {
  ConfigureStorageInput,
  ConfigureStorageResult,
  LocalDriveOption,
  NetworkDriveOption,
  NetworkGateState,
  NetworkLinkInfo,
  NetworkLinkState,
  ScreenPickerRequest,
  StorageSetupState,
  VaultStatusSummary
} from '@shared/types';
import { registerIpcHandlers } from './ipc';
import { AccountNotifier } from './services/accountNotifier';
import { AlertPopups } from './services/alertPopups';
import { drawAccountPicture, platformMark } from './services/accountPicture';
import { AppAlerts } from './services/appAlerts';
import { getAppHost } from './services/appHost';
import { AppStore } from './services/appStore';
import { AvatarService } from './services/avatarService';
import { BrowserSignIn } from './services/browserSignIn';
import { DesktopAppManager } from './services/desktopAppManager';
import { detectDesktopApps } from './services/desktopApps';
import { NativeZaloManager } from './services/nativeZaloManager';
import {
  detectLocalStorageDrives,
  detectWindowsNetworkDrives,
  probePathAccess,
  suggestDefaultVaultPath,
  toUncPath,
  type PathAccessResult
} from './services/networkDrive';
import { NetworkHealthMonitor } from './services/networkHealth';
import { NetworkVaultService } from './services/networkVault';
import { SessionManager } from './services/sessionManager';
import {
  findLegacyPrismData,
  getBootstrapConfigPath,
  isDataFolderInUse,
  isStoragePathAccessibleSync,
  readStorageBootstrapSync,
  validateStorageTargetPath,
  writeStorageBootstrap
} from './services/storageBootstrap';
import { freeBytesAt } from './services/dataTransfer';
import { StorageModeSwitcher } from './services/storageMode';
import { resolveAccountPreloadPath, ViewManager } from './services/viewManager';
import { WebAlerts } from './services/webAlerts';

// Read lightweight storage bootstrap pointer BEFORE app.whenReady() so Electron's own
// userData / sessionData live on the user's chosen drive (Drive C:, Drive D:, or custom)
// on every launch after initial setup. On first launch, the app opens the First-Run Storage
// Setup screen so the user explicitly chooses Drive C: or Drive D: (with Network Drive optional).
const bootstrapConfigPath = getBootstrapConfigPath(app.getPath('appData'));
let bootStorageConfigured = false;
let bootStorageMissingReason = '';
let activeDataRoot = app.getPath('userData');
let finishMoveFrom = '';
let startupWarning = '';

(function applyInitialStorageBootstrap(): void {
  const boot = readStorageBootstrapSync(bootstrapConfigPath);
  if (!boot || !boot.initialized || !boot.dataStoragePath) {
    return;
  }

  if (isStoragePathAccessibleSync(boot.dataStoragePath)) {
    app.setPath('userData', boot.dataStoragePath);
    app.setPath('sessionData', boot.dataStoragePath);
    activeDataRoot = boot.dataStoragePath;
    finishMoveFrom = boot.finishMoveFrom || '';
    bootStorageConfigured = true;
  } else {
    bootStorageConfigured = false;
    bootStorageMissingReason = `Không tìm thấy thư mục dữ liệu đã chọn trước đó (${boot.dataStoragePath}). Vui lòng kết nối lại ổ đĩa hoặc chọn ổ lưu mới.`;
  }
})();

// Bind explicit Windows AppUserModelId matching electron-builder.yml (`appId`)
// so Windows 10/11 Action Center displays native Toast notifications from Facebook,
// Messenger, Instagram, LinkedIn, Telegram, and Zalo reliably!
if (process.platform === 'win32') {
  app.setAppUserModelId('com.sagesocial.desktop');
}

// Ensure Chromium behaves cleanly as a regular browser (no navigator.webdriver flag)
// and enables modern GPU/media pipelines for Facebook/Instagram Stories, Reels & WebRTC calls.
// NOTE: Do NOT enable `MediaFoundationClearPlayback` in Electron — its sandboxed
// MediaFoundationRendererClient crashes (`PIPELINE_ERROR_INITIALIZATION_FAILED`) on
// Facebook Stories/Reels and WebM/MP4 playback. Standard D3D11 + MediaFoundationAudioDecoder
// decodes H.264, HEVC, AAC, VP9, AV1, and Opus cleanly in both <video> and DASH/MSE.
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
// Overlay scrollbars: thin, over the page, only while scrolling.
app.commandLine.appendSwitch(
  'enable-features',
  'PlatformHEVCDecoderSupport,FluentScrollbar,FluentOverlayScrollbar'
);
app.commandLine.appendSwitch('ignore-gpu-blocklist');

// Single-instance lock prevents two copies from colliding on the same Zalo profiles
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let autoSyncTimer: NodeJS.Timeout | null = null;
let startupRetryTimer: NodeJS.Timeout | null = null;
let hasEnteredWorkspace = false;
let networkCheckInFlight = false;
let syncAllInFlight: Promise<VaultStatusSummary> | null = null;
let catchUpTimer: NodeJS.Timeout | null = null;
let lastLockHeartbeatAt = 0;
let usingUncPath = false;
let transferActive = false;
let storageMode: StorageModeSwitcher;

const pendingScreenPickers = new Map<
  string,
  (sel: { sourceId: string; withAudio: boolean } | null) => void
>();

function clearAllPendingScreenPickers(): void {
  if (pendingScreenPickers.size === 0) return;
  for (const resolver of pendingScreenPickers.values()) {
    try {
      resolver(null);
    } catch {
      // ignore
    }
  }
  pendingScreenPickers.clear();
}

let store: AppStore;
let vault: NetworkVaultService;
let sessionManager: SessionManager;
let viewManager: ViewManager;
let nativeZaloManager: NativeZaloManager;
let desktopApps: DesktopAppManager;
let browserSignIn: BrowserSignIn;
let avatarService: AvatarService;
let notifier: AccountNotifier;
let appAlerts: AppAlerts;
let webAlerts: WebAlerts;

let cachedLocalDrives: LocalDriveOption[] = [];
let cachedDrives: NetworkDriveOption[] = [];
let pendingSyncAccounts = new Set<string>();

let storageSetup: StorageSetupState = {
  required: !bootStorageConfigured,
  currentDataPath: bootStorageConfigured ? activeDataRoot : '',
  reason: bootStorageMissingReason || undefined,
  localDrives: [],
  networkDrives: []
};

let vaultStatus: VaultStatusSummary = {
  enabled: false,
  configured: false,
  networkPath: '',
  reachable: false,
  state: 'unconfigured',
  pendingAccounts: [],
  detectedDrives: [],
  message: 'Đang lưu dữ liệu cục bộ (Ổ đĩa Network đang tắt)'
};

let networkGate: NetworkGateState = {
  mode: 'connected',
  networkPath: '',
  reason: '',
  retrying: false,
  detectedDrives: []
};

function isSameFsPath(a: string, b: string): boolean {
  const ra = path.resolve(a);
  const rb = path.resolve(b);
  return process.platform === 'win32' ? ra.toLowerCase() === rb.toLowerCase() : ra === rb;
}

function isNetworkVaultActive(): boolean {
  return Boolean(store?.getSettings().networkVaultEnabled);
}

function syncBlockedState(): void {
  const blocked =
    storageSetup.required ||
    transferActive ||
    (isNetworkVaultActive() && networkGate.mode !== 'connected');
  if (blocked) {
    clearAllPendingScreenPickers();
  }
  viewManager?.setNetworkBlocked(blocked);
  nativeZaloManager?.setNetworkBlocked(blocked);
  desktopApps?.setNetworkBlocked(blocked);
}

function pushStorageSetup(next: StorageSetupState): void {
  storageSetup = next;
  syncBlockedState();
  sendToRenderer('sage:event-storage-setup', storageSetup);
}

function pushNetworkGate(next: NetworkGateState): void {
  networkGate = next;
  syncBlockedState();
  sendToRenderer('sage:event-network-gate', networkGate);
}

function stopStartupRetryTimer(): void {
  if (startupRetryTimer) {
    clearInterval(startupRetryTimer);
    startupRetryTimer = null;
  }
}

function stopNetworkBackgroundTimers(): void {
  stopStartupRetryTimer();
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
  if (catchUpTimer) {
    clearTimeout(catchUpTimer);
    catchUpTimer = null;
  }
  networkHealth.stop();
}

/**
 * Checks the Network Drive by its configured path, then by the \\server\share path behind the drive
 * letter. Windows often drops the letter after sleep or a server restart while the share itself is
 * already back, and touching the share also makes Windows restore the letter.
 */
async function probeVault(request: {
  deep: boolean;
  timeoutMs: number;
}): Promise<PathAccessResult> {
  const { networkVaultPath, networkVaultUncPath } = store.getSettings();
  const useRoot = (root: string, viaUnc: boolean): void => {
    // Never move the root under a running sync.
    if (syncAllInFlight || transferActive || vault.getNetworkRoot() === root) return;
    vault.setNetworkRoot(root);
    usingUncPath = viaUnc;
  };

  const primary = await probePathAccess(networkVaultPath, request.timeoutMs, request);
  if (primary.reachable && primary.writable) {
    useRoot(networkVaultPath, false);
    return primary;
  }
  if (networkVaultUncPath && networkVaultUncPath !== networkVaultPath) {
    const direct = await probePathAccess(networkVaultUncPath, request.timeoutMs, request);
    if (direct.reachable && direct.writable) {
      useRoot(networkVaultUncPath, true);
      return direct;
    }
  }
  return primary;
}

const networkHealth = new NetworkHealthMonitor({
  probe: probeVault,
  isBusy: () => Boolean(syncAllInFlight),
  onChange: (next, previous) => handleLinkChange(next, previous),
  onHealthyTick: () => {
    if (Date.now() - lastLockHeartbeatAt < 60_000) return;
    lastLockHeartbeatAt = Date.now();
    void refreshProfileLocks();
  }
});

async function refreshProfileLocks(): Promise<void> {
  const openIds = new Set([
    ...viewManager.getMountedAccountIds(),
    ...nativeZaloManager.getRunningAccountIds()
  ]);
  for (const id of openIds) {
    await vault.acquireProfileLock(id).catch(() => {});
  }
}

function currentLink(): NetworkLinkInfo {
  return { ...networkHealth.getInfo(), viaUnc: usingUncPath || undefined };
}

function isNetworkUsable(): boolean {
  return (
    isNetworkVaultActive() &&
    networkGate.mode === 'connected' &&
    Boolean(vault.getNetworkRoot()) &&
    networkHealth.isRunning() &&
    networkHealth.getState() !== 'offline'
  );
}

function pushVaultStatus(next: VaultStatusSummary): void {
  vaultStatus = { ...next, link: isNetworkVaultActive() ? currentLink() : undefined };
  sendToRenderer('sage:event-vault-status', vaultStatus);
}

/**
 * Accounts run from their local copy, so losing the share while working never hides them.
 * They keep running, and everything is synced once the share answers again.
 */
function handleLinkChange(next: NetworkLinkInfo, previous: NetworkLinkState): void {
  if (!isNetworkVaultActive() || isQuitting) return;
  const netPath = store.getSettings().networkVaultPath;

  if (next.state === 'offline') {
    pushVaultStatus({
      ...vaultStatus,
      reachable: false,
      state: 'offline',
      message:
        'Ổ Network đang mất kết nối. Tài khoản vẫn dùng được, dữ liệu sẽ tự đồng bộ khi có mạng lại.'
    });
    if (previous === 'offline') return;
    viewManager?.setAllSyncState('offline');
    // The exception: Zalo reading its database straight off the share cannot go on without it.
    if (store.getSettings().directNetworkZalo && nativeZaloManager.getRunningAccountIds().length) {
      pushNetworkGate({
        mode: 'disconnected',
        networkPath: netPath,
        reason: next.reason || `Mất kết nối đến ổ đĩa Network (${netPath})`,
        retrying: true,
        disconnectedAt: new Date().toISOString(),
        lastCheckedAt: new Date().toISOString(),
        detectedDrives: cachedDrives
      });
    }
    return;
  }

  if (next.state === 'unstable') {
    pushVaultStatus(vaultStatus);
    return;
  }

  pushVaultStatus({
    ...vaultStatus,
    enabled: true,
    configured: true,
    networkPath: netPath,
    reachable: true,
    state: 'synced',
    message: `Đã kết nối ổ đĩa Network (${netPath})`
  });
  if (previous !== 'offline') return;

  viewManager?.setAllSyncState('synced');
  sendToRenderer('sage:event-toast', {
    kind: 'success',
    text: 'Đã kết nối lại ổ Network, đang đồng bộ phần còn thiếu'
  });
  if (networkGate.mode !== 'connected') void enterOrResumeWorkspace(false);
  scheduleCatchUpSync(1_500);
}

/** Uploads downloads and account changes that piled up while the share was away. */
function scheduleCatchUpSync(delayMs: number): void {
  if (catchUpTimer) clearTimeout(catchUpTimer);
  catchUpTimer = setTimeout(async () => {
    catchUpTimer = null;
    if (isQuitting || transferActive || !isNetworkUsable()) return;
    await vault.ensureVaultInitialized().catch(() => false);
    const moved = await vault.flushQueuedDownloadsToNetwork().catch(() => 0);
    if (moved > 0) {
      sendToRenderer('sage:event-toast', {
        kind: 'success',
        text: `Đã chuyển ${moved} tệp tải xuống đang chờ lên ổ Network`
      });
    }
    await syncAllAccounts().catch(() => {});
  }, delayMs);
}

/** Remembers the \\server\share path behind the drive letter while Windows still knows it. */
async function rememberUncPath(drives: NetworkDriveOption[]): Promise<void> {
  const { networkVaultPath, networkVaultUncPath } = store.getSettings();
  if (!networkVaultPath) return;
  for (const drive of drives) {
    const unc = toUncPath(networkVaultPath, drive.root, drive.displayRoot);
    if (unc && unc !== networkVaultUncPath) {
      sendToRenderer(
        'sage:event-settings',
        await store.updateSettings({ networkVaultUncPath: unc })
      );
      return;
    }
  }
}

function ensureStartupRetryLoop(): void {
  if (startupRetryTimer) return;
  startupRetryTimer = setInterval(() => {
    if (
      isQuitting ||
      hasEnteredWorkspace ||
      !isNetworkVaultActive() ||
      networkGate.mode !== 'startup-blocked'
    ) {
      stopStartupRetryTimer();
      return;
    }
    void verifyOrReconnectNetwork(false);
  }, 4000);
}

function buildLocalModeVaultStatus(): VaultStatusSummary {
  const settings = store?.getSettings();
  const dataPath = settings?.dataStoragePath || activeDataRoot;
  const savedNetPath = settings?.networkVaultPath || '';
  return {
    enabled: false,
    configured: Boolean(savedNetPath),
    networkPath: savedNetPath,
    reachable: false,
    state: 'unconfigured',
    lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
    pendingAccounts: [],
    detectedDrives: cachedDrives,
    message: dataPath
      ? `Đang lưu cục bộ tại ${dataPath} (Ổ đĩa Network đang tắt)`
      : 'Đang lưu cục bộ (Ổ đĩa Network đang tắt)'
  };
}

async function enterOrResumeWorkspace(
  notifyReconnect = false,
  options: { networkDown?: boolean } = {}
): Promise<void> {
  stopStartupRetryTimer();
  const firstEntry = !hasEnteredWorkspace;
  hasEnteredWorkspace = true;

  const netEnabled = isNetworkVaultActive();
  pushNetworkGate({
    mode: 'connected',
    networkPath: netEnabled ? vault.getNetworkRoot() : '',
    reason: '',
    retrying: false,
    lastCheckedAt: new Date().toISOString(),
    detectedDrives: cachedDrives
  });

  if (netEnabled) {
    if (!options.networkDown) await vault.ensureVaultInitialized().catch(() => false);
    networkHealth.start(options.networkDown ? 'offline' : 'online');
    scheduleBackgroundSync();
    pushVaultStatus(vaultStatus);
    if (!options.networkDown) scheduleCatchUpSync(60_000);
  }

  const activeId = store.getActiveAccountId();
  if (firstEntry) {
    if (activeId) {
      await activateSelectedAccount(activeId);
    }
    void runBackgroundAccounts();
  } else {
    if (activeId) {
      await activateSelectedAccount(activeId);
    }
    if (netEnabled) {
      if (notifyReconnect) {
        sendToRenderer('sage:event-toast', {
          kind: 'success',
          text: `Đã kết nối lại ổ đĩa Network (${vault.getNetworkRoot()})`
        });
      }
    }
  }
}

/**
 * Strict Network Gate check used ONLY when the optional Network Drive Vault is enabled.
 * When Network Vault is disabled (default local C:/D: mode), immediately clears the gate.
 */
async function verifyOrReconnectNetwork(refreshDrives = true): Promise<NetworkGateState> {
  if (!isNetworkVaultActive()) {
    stopNetworkBackgroundTimers();
    vault.setNetworkRoot('');
    pushVaultStatus(buildLocalModeVaultStatus());
    if (!storageSetup.required) {
      await enterOrResumeWorkspace(false);
    } else {
      pushNetworkGate({
        mode: 'connected',
        networkPath: '',
        reason: '',
        retrying: false,
        detectedDrives: cachedDrives
      });
    }
    return networkGate;
  }

  // Already working: the monitor owns the connection, the user just asks for a check right now.
  if (hasEnteredWorkspace && networkGate.mode === 'connected' && networkHealth.isRunning()) {
    if (refreshDrives) void refreshNetworkDrives();
    await networkHealth.checkNow();
    return networkGate;
  }

  if (networkCheckInFlight) return networkGate;
  networkCheckInFlight = true;

  try {
    const netPath = vault.getNetworkRoot();
    if (networkGate.mode !== 'connected') {
      pushNetworkGate({
        ...networkGate,
        networkPath: netPath,
        retrying: true
      });
    }

    if (refreshDrives || cachedDrives.length === 0) {
      void refreshNetworkDrives();
    }

    const nowIso = new Date().toISOString();

    if (!netPath) {
      const msg =
        'Ổ đĩa Network đang được bật nhưng chưa chọn thư mục Vault. Hãy chọn ổ đĩa Network hoặc tắt tùy chọn này để dùng lưu cục bộ.';
      pushVaultStatus({
        enabled: true,
        configured: false,
        networkPath: '',
        reachable: false,
        state: 'unconfigured',
        lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
        pendingAccounts: Array.from(pendingSyncAccounts),
        detectedDrives: cachedDrives,
        message: msg
      });

      pushNetworkGate({
        mode: hasEnteredWorkspace ? 'disconnected' : 'startup-blocked',
        networkPath: '',
        reason: msg,
        retrying: false,
        disconnectedAt: hasEnteredWorkspace
          ? networkGate.disconnectedAt || nowIso
          : undefined,
        lastCheckedAt: nowIso,
        detectedDrives: cachedDrives
      });
      if (!hasEnteredWorkspace) ensureStartupRetryLoop();
      return networkGate;
    }

    const access = await probeVault({ deep: true, timeoutMs: 6_000 });
    if (access.reachable && access.writable) {
      const wasBlocked = networkGate.mode !== 'connected';
      pushVaultStatus({
        enabled: true,
        configured: true,
        networkPath: netPath,
        reachable: true,
        state: 'synced',
        lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
        pendingAccounts: Array.from(pendingSyncAccounts),
        detectedDrives: cachedDrives,
        message: `Đã kết nối ổ đĩa Network (${netPath})`
      });

      if (wasBlocked || !hasEnteredWorkspace) {
        await enterOrResumeWorkspace(hasEnteredWorkspace && wasBlocked);
      } else {
        scheduleBackgroundSync();
        networkHealth.start('online');
      }
      return networkGate;
    }

    const reason =
      access.error ||
      `Không thể kết nối đến ổ đĩa Network (${netPath}). Vui lòng kiểm tra máy chủ mạng / kết nối LAN.`;

    vaultStatus = {
      enabled: true,
      configured: true,
      networkPath: netPath,
      reachable: false,
      state: 'offline',
      lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
      pendingAccounts: Array.from(pendingSyncAccounts),
      detectedDrives: cachedDrives,
      message: reason
    };
    viewManager?.setAllSyncState('offline');
    pushVaultStatus(vaultStatus);

    pushNetworkGate({
      mode: hasEnteredWorkspace ? 'disconnected' : 'startup-blocked',
      networkPath: netPath,
      reason,
      retrying: false,
      disconnectedAt: hasEnteredWorkspace
        ? networkGate.disconnectedAt || nowIso
        : undefined,
      lastCheckedAt: nowIso,
      detectedDrives: cachedDrives
    });

    if (!hasEnteredWorkspace) {
      ensureStartupRetryLoop();
    }
    return networkGate;
  } finally {
    networkCheckInFlight = false;
  }
}

async function configureStorage(input: ConfigureStorageInput): Promise<ConfigureStorageResult> {
  const wasConfigured = !storageSetup.required && store.getSettings().storageConfigured;
  const currentDataDir = store.getSettings().dataStoragePath || activeDataRoot;

  const validation = await validateStorageTargetPath(
    input.dataStoragePath,
    wasConfigured ? currentDataDir : undefined
  );
  if (!validation.valid) {
    return {
      success: false,
      dataStoragePath: currentDataDir,
      migratedFiles: 0,
      migratedBytes: 0,
      importedExistingAccounts: 0,
      error: validation.error
    };
  }

  // This process holds its own data folder open too, so that one is never "in use by another app".
  const targetInUse =
    !isSameFsPath(app.getPath('userData'), validation.normalizedPath) &&
    (await isDataFolderInUse(validation.normalizedPath));
  if (targetInUse) {
    return {
      success: false,
      dataStoragePath: currentDataDir,
      migratedFiles: 0,
      migratedBytes: 0,
      importedExistingAccounts: 0,
      error:
        'Một ứng dụng khác đang mở trên thư mục này. Hãy thoát hẳn Prism Social (chuột phải biểu tượng ở khay hệ thống → Thoát hoàn toàn) rồi thử lại.'
    };
  }

  const nextNetEnabled =
    typeof input.networkVaultEnabled === 'boolean'
      ? input.networkVaultEnabled
      : store.getSettings().networkVaultEnabled;
  const nextNetPath =
    typeof input.networkVaultPath === 'string'
      ? input.networkVaultPath.trim()
      : store.getSettings().networkVaultPath;

  if (nextNetEnabled && !nextNetPath) {
    return {
      success: false,
      dataStoragePath: currentDataDir,
      migratedFiles: 0,
      migratedBytes: 0,
      importedExistingAccounts: 0,
      error: 'Vui lòng chọn thư mục trên ổ đĩa Network hoặc tắt tùy chọn đồng bộ Network.'
    };
  }

  const targetDir = validation.normalizedPath;
  const pathChanged = !wasConfigured || !isSameFsPath(currentDataDir, targetDir);
  const movesData = wasConfigured && pathChanged && input.migrateExisting !== false;

  let migratedFiles = 0;
  let migratedBytes = 0;

  try {
    if (movesData) {
      const needed = (await vault.measureLocalData(currentDataDir)) + 500 * 1024 * 1024;
      const free = await freeBytesAt(targetDir);
      if (free < needed) {
        const gb = (bytes: number): string => `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
        throw new Error(`Ổ đích còn trống ${gb(free)}, cần khoảng ${gb(needed)}.`);
      }
    }
    if (wasConfigured && pathChanged) {
      stopNetworkBackgroundTimers();
      await syncAllInFlight?.catch(() => {});
      await nativeZaloManager.closeAllActiveInstances();
      await desktopApps.closeAll();
      await viewManager.destroyAllViewsForShutdown();
      for (const acc of store.getAccounts()) {
        sessionManager.releaseSessionReference(acc.id);
      }

      if (movesData) {
        const mig = await vault.migrateLocalStorageData(currentDataDir, targetDir);
        migratedFiles = mig.copiedFiles;
        migratedBytes = mig.totalBytes;
      }
    }

    await writeStorageBootstrap(
      bootstrapConfigPath,
      targetDir,
      movesData ? currentDataDir : undefined
    );

    const { adoptedExistingAccounts } = await store.relocate(targetDir, {
      adoptExistingIfPresent: !wasConfigured,
      overrideSettings: {
        dataStoragePath: targetDir,
        storageConfigured: true,
        networkVaultEnabled: nextNetEnabled,
        networkVaultPath: nextNetPath
      }
    });

    if (!isSameFsPath(app.getPath('userData'), targetDir)) {
      // Chromium reads its data folder and cookie key only at start-up. Going on without a restart
      // would encrypt new logins with a key that is gone at the next launch.
      setTimeout(relaunchApp, 1_200);
      return {
        success: true,
        dataStoragePath: targetDir,
        migratedFiles,
        migratedBytes,
        importedExistingAccounts: adoptedExistingAccounts,
        restarting: true
      };
    }

    activeDataRoot = targetDir;
    vault.setLocalRoots(
      path.join(targetDir, 'profiles-runtime'),
      path.join(targetDir, 'downloads')
    );
    vault.setNetworkRoot(nextNetEnabled ? nextNetPath : '');

    cachedLocalDrives = await detectLocalStorageDrives().catch(() => cachedLocalDrives);

    pushStorageSetup({
      required: false,
      currentDataPath: targetDir,
      reason: undefined,
      localDrives: cachedLocalDrives,
      networkDrives: cachedDrives
    });

    sendToRenderer('sage:event-settings', store.getSettings());
    sendToRenderer('sage:event-accounts', store.getAccounts());

    if (nextNetEnabled) {
      await verifyOrReconnectNetwork(true);
    } else {
      stopNetworkBackgroundTimers();
      pushVaultStatus(buildLocalModeVaultStatus());
      viewManager.setAllSyncState('unconfigured');
      await enterOrResumeWorkspace(false);
    }

    return {
      success: true,
      dataStoragePath: targetDir,
      migratedFiles,
      migratedBytes,
      importedExistingAccounts: adoptedExistingAccounts
    };
  } catch (err) {
    return {
      success: false,
      dataStoragePath: currentDataDir,
      migratedFiles,
      migratedBytes,
      importedExistingAccounts: 0,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

/** Runs once after the data folder changed, before any account opens. See `finishMoveFrom`. */
async function completeLocalMove(): Promise<void> {
  if (!finishMoveFrom || isSameFsPath(finishMoveFrom, activeDataRoot)) return;
  try {
    await vault.finishLocalMove(finishMoveFrom, activeDataRoot);
  } catch (err) {
    console.error('[storage] Could not finish moving the data folder', err);
    startupWarning =
      'Một số tài khoản có thể phải đăng nhập lại: chưa chép được hết phiên đăng nhập từ thư mục cũ.';
  }
  finishMoveFrom = '';
  // Cleared even after a failure: from here on the new folder holds the newer data, and copying
  // again at a later start would overwrite it. Antivirus can briefly refuse the write.
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    try {
      await writeStorageBootstrap(bootstrapConfigPath, activeDataRoot);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
    }
  }
}

/** Leaves without the shutdown sync: nothing is open, and the new process takes over at once. */
function relaunchApp(): void {
  isQuitting = true;
  stopNetworkBackgroundTimers();
  app.relaunch({
    execPath: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath,
    // Electron drops the arguments once execPath is given; a development run needs its app path.
    args: app.isPackaged ? [] : process.argv.slice(1)
  });
  tray?.destroy();
  app.exit(0);
}

async function refreshNetworkDrives(): Promise<void> {
  const drives = await detectWindowsNetworkDrives().catch(() => cachedDrives);
  cachedDrives = drives;
  storageSetup = { ...storageSetup, networkDrives: drives };
  sendToRenderer('sage:event-storage-setup', storageSetup);
  pushVaultStatus({ ...vaultStatus, detectedDrives: drives });
  if (networkGate.mode !== 'connected') {
    networkGate = { ...networkGate, detectedDrives: drives };
    sendToRenderer('sage:event-network-gate', networkGate);
  }
  await rememberUncPath(drives).catch(() => {});
}

/** Lets the user start with the local copies while the share is down. Syncing resumes by itself. */
async function workWithoutNetwork(): Promise<NetworkGateState> {
  if (isNetworkVaultActive() && networkGate.mode === 'startup-blocked') {
    await enterOrResumeWorkspace(false, { networkDown: true });
  }
  return networkGate;
}

async function setNetworkVaultEnabled(
  enabled: boolean,
  vaultPath?: string
): Promise<VaultStatusSummary> {
  const cleanedPath =
    typeof vaultPath === 'string' ? vaultPath.trim() : store.getSettings().networkVaultPath;
  const pathChanged = cleanedPath !== store.getSettings().networkVaultPath;
  const updated = await store.updateSettings({
    networkVaultEnabled: enabled,
    networkVaultPath: cleanedPath,
    ...(pathChanged ? { networkVaultUncPath: '' } : {})
  });
  sendToRenderer('sage:event-settings', updated);
  networkHealth.stop();
  usingUncPath = false;

  if (enabled) {
    vault.setNetworkRoot(updated.networkVaultPath);
    if (updated.networkVaultPath) {
      await vault.ensureVaultInitialized().catch(() => {});
      const accounts = store.getAccounts();
      if (accounts.length > 0) {
        await vault.writeVaultManifest(accounts).catch(() => {});
      }
    }
    await verifyOrReconnectNetwork(true);
    return vaultStatus;
  }

  stopNetworkBackgroundTimers();
  vault.setNetworkRoot('');
  pushVaultStatus(buildLocalModeVaultStatus());
  viewManager?.setAllSyncState('unconfigured');

  if (!storageSetup.required) {
    await enterOrResumeWorkspace(false);
  } else {
    pushNetworkGate({
      mode: 'connected',
      networkPath: '',
      reason: '',
      retrying: false,
      detectedDrives: cachedDrives
    });
  }
  return vaultStatus;
}

function sendToRenderer(channel: string, payload: unknown): void {
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

async function refreshVaultStatus(refreshDrives = false): Promise<VaultStatusSummary> {
  if (refreshDrives) {
    cachedDrives = await detectWindowsNetworkDrives();
  }

  if (!isNetworkVaultActive()) {
    pushVaultStatus(buildLocalModeVaultStatus());
    return vaultStatus;
  }

  const netPath = vault.getNetworkRoot();
  if (!netPath) {
    const suggested = suggestDefaultVaultPath(cachedDrives);
    pushVaultStatus({
      enabled: true,
      configured: false,
      networkPath: '',
      reachable: false,
      state: 'unconfigured',
      lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
      pendingAccounts: Array.from(pendingSyncAccounts),
      detectedDrives: cachedDrives,
      message: suggested
        ? `Phát hiện ổ đĩa mạng (${suggested}) — nhấn để kích hoạt đồng bộ Network Vault`
        : 'Chưa cấu hình đường dẫn ổ đĩa Network'
    });
    return vaultStatus;
  }

  const access = await probeVault({ deep: false, timeoutMs: 6_000 });
  if (access.reachable && access.writable) {
    vaultStatus = {
      enabled: true,
      configured: true,
      networkPath: netPath,
      reachable: true,
      state: 'synced',
      lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
      pendingAccounts: Array.from(pendingSyncAccounts),
      detectedDrives: cachedDrives,
      message: `Đã kết nối ổ đĩa Network (${netPath})`
    };
  } else {
    vaultStatus = {
      enabled: true,
      configured: true,
      networkPath: netPath,
      reachable: false,
      state: 'offline',
      lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
      pendingAccounts: Array.from(pendingSyncAccounts),
      detectedDrives: cachedDrives,
      message:
        access.error ||
        'Ổ đĩa Network tạm ngắt — vui lòng kiểm tra kết nối mạng hoặc chuyển về lưu cục bộ'
    };
    viewManager?.setAllSyncState('offline');
    networkHealth.reportIoFailure();
  }

  pushVaultStatus(vaultStatus);
  return vaultStatus;
}

async function activateSelectedAccount(accountId: string | null): Promise<void> {
  if (
    storageSetup.required ||
    transferActive ||
    (isNetworkVaultActive() && networkGate.mode !== 'connected')
  ) {
    return;
  }
  const account = accountId ? store.getAccountById(accountId) || null : null;
  const kind = account ? accountKind(account) : 'web';
  // Whatever covered the stage goes first, so two accounts never show at once.
  if (kind !== 'web') await viewManager.activateAccount(null);
  if (kind !== 'zalo-pc') await nativeZaloManager.activateAccount(null);
  if (kind !== 'desktop-app') await desktopApps.activateAccount(null);

  if (kind === 'zalo-pc') await nativeZaloManager.activateAccount(account);
  else if (kind === 'desktop-app') await desktopApps.activateAccount(account);
  else await viewManager.activateAccount(accountId);
  if (account && mainWindow?.isVisible() && !mainWindow.isMinimized()) notifier.clear(account.id);
}

/** The user is looking at this account right now. */
function isAccountInFront(accountId: string): boolean {
  if (nativeZaloManager.isInFront(accountId) || desktopApps.isInFront(accountId)) return true;
  return (
    store.getActiveAccountId() === accountId &&
    Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused())
  );
}

function showAccount(accountId: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  sendToRenderer('sage:event-select-account', accountId);
}

function canRunAccounts(): boolean {
  return (
    !isQuitting &&
    !transferActive &&
    !storageSetup.required &&
    (!isNetworkVaultActive() || networkGate.mode === 'connected')
  );
}

let backgroundStart: Promise<void> | null = null;

/**
 * Starts the accounts that are to notify, one after the other. An account only hears about new
 * messages while its page or app runs.
 */
function runBackgroundAccounts(): Promise<void> {
  for (const { id } of store.getAccounts()) void notifier.preparePicture(id);
  backgroundStart ??= (async () => {
    await viewManager.warmKeepAliveAccounts();
    for (const account of [...store.getAccounts()]) {
      if (!canRunAccounts()) return;
      if (!account.keepAlive || !store.getAccountById(account.id)) continue;
      const kind = accountKind(account);
      if (kind === 'desktop-app') await desktopApps.openInBackground(account);
      if (kind !== 'zalo-pc') continue;
      // Another PC may have this Zalo open. Here it then only starts when the user asks for it.
      const { acquired, conflict } = await vault.acquireProfileLock(account.id);
      if (acquired) await nativeZaloManager.ensureLaunched(account);
      else {
        viewManager.updateSyncStatus(account.id, {
          hasConflict: true,
          conflictOwner: conflict?.machineName,
          syncState: 'conflict'
        });
      }
    }
  })()
    .catch((err: unknown) => console.error('[background] Could not start every account', err))
    .finally(() => {
      backgroundStart = null;
    });
  return backgroundStart;
}

async function syncSingleAccount(
  accountId: string,
  forceSnapshot = false
): Promise<{ success: boolean; error?: string }> {
  const account = store.getAccountById(accountId);
  if (!account) return { success: false, error: 'Không tìm thấy tài khoản' };
  if (!isSyncedAccount(account)) return { success: true };

  if (!isNetworkUsable()) {
    const enabled = isNetworkVaultActive() && Boolean(vault.getNetworkRoot());
    if (enabled) pendingSyncAccounts.add(accountId);
    viewManager.updateSyncStatus(accountId, { syncState: enabled ? 'offline' : 'unconfigured' });
    return {
      success: false,
      error: enabled
        ? 'Ổ Network đang mất kết nối. App sẽ tự đồng bộ khi có mạng lại.'
        : 'Ổ đĩa Network chưa được bật'
    };
  }

  const access = await vault.isReachable(6_000);
  if (!access.reachable || !access.writable) {
    pendingSyncAccounts.add(accountId);
    networkHealth.reportIoFailure();
    return { success: false, error: access.error || 'Mất kết nối ổ đĩa Network' };
  }

  viewManager.updateSyncStatus(accountId, { syncState: 'syncing', lastSyncError: undefined });

  const isNativeZalo = account.platform === 'zalo' && account.variantId === 'zalo-native';
  const preferDirectNetwork =
    store.getSettings().networkVaultEnabled && store.getSettings().directNetworkZalo === true;
  let result: Awaited<ReturnType<NetworkVaultService['syncProfileToNetwork']>>;

  if (isNativeZalo) {
    result = await vault.syncNativeZaloToNetwork(
      account,
      undefined,
      forceSnapshot,
      preferDirectNetwork
    );
  } else {
    await sessionManager.flushSession(accountId);
    const portableCookies = await sessionManager.exportPortableCookies(accountId);
    result = await vault.syncProfileToNetwork(account, portableCookies);
  }

  if (result.success) {
    pendingSyncAccounts.delete(accountId);
    await store.updateAccountSyncMeta(accountId, result.revision, result.syncedAt);
    const metrics = await vault.getAccountStorageMetrics(account, preferDirectNetwork);
    viewManager.updateSyncStatus(accountId, {
      syncState: 'synced',
      lastSyncedAt: result.syncedAt,
      lastSyncError: undefined,
      hasConflict: false,
      conflictOwner: undefined,
      chatDbBytes: result.chatDbBytes || metrics.chatDbBytes,
      mediaBytes: metrics.mediaBytes
    });
    return { success: true };
  }

  pendingSyncAccounts.add(accountId);
  viewManager.updateSyncStatus(accountId, {
    syncState: result.conflictOwner ? 'conflict' : 'error',
    hasConflict: Boolean(result.conflictOwner),
    conflictOwner: result.conflictOwner,
    lastSyncError: result.error
  });
  if (!result.conflictOwner) networkHealth.reportIoFailure();
  return { success: false, error: result.error };
}

async function syncAllAccounts(forceSnapshot = false): Promise<VaultStatusSummary> {
  if (!isNetworkUsable() || transferActive) {
    return vaultStatus;
  }
  if (syncAllInFlight) {
    return syncAllInFlight;
  }

  const run = async (): Promise<VaultStatusSummary> => {
    const access = await vault.isReachable(6_000);
    if (!access.reachable || !access.writable) {
      networkHealth.reportIoFailure();
      return vaultStatus;
    }

    pushVaultStatus({
      ...vaultStatus,
      enabled: true,
      state: 'syncing',
      message: 'Đang đồng bộ dữ liệu chat & phiên đăng nhập lên ổ đĩa Network...'
    });

    const accounts = store.getAccounts().filter(isSyncedAccount);
    const ordered = [...accounts].sort((a, b) => {
      if (a.platform === 'zalo' && b.platform !== 'zalo') return -1;
      if (b.platform === 'zalo' && a.platform !== 'zalo') return 1;
      return 0;
    });

    let anyError = false;
    for (const acc of ordered) {
      if (!isNetworkUsable() || transferActive) break;
      const res = await syncSingleAccount(acc.id, forceSnapshot);
      if (!res.success) anyError = true;
    }

    if (!isNetworkUsable()) {
      return vaultStatus;
    }

    await vault.writeVaultManifest(store.getAccounts()).catch(() => {});

    const nowIso = new Date().toISOString();
    const refreshed = await refreshVaultStatus(false);
    if (refreshed.reachable && anyError) {
      pushVaultStatus({
        ...refreshed,
        state: 'error',
        message: 'Có tài khoản chưa đồng bộ được. Mở mục Lưu trữ để xem lý do.'
      });
    }
    if (refreshed.reachable && !anyError) {
      pushVaultStatus({
        ...refreshed,
        enabled: true,
        state: 'synced',
        lastGlobalSyncAt: nowIso,
        pendingAccounts: [],
        message: `Đã đồng bộ an toàn ${ordered.length} tài khoản lên ổ đĩa Network`
      });
    }

    return vaultStatus;
  };

  syncAllInFlight = run().finally(() => {
    syncAllInFlight = null;
  });
  return syncAllInFlight;
}

function isPathOnLocalSystemDrive(targetPath: string): boolean {
  const trimmed = targetPath.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('\\\\')) return false;
  const match = /^([A-Za-z]):/.exec(trimmed);
  if (!match) return false;
  const letter = match[1].toUpperCase();
  const detected = cachedDrives.find((d) => d.letter.toUpperCase() === letter);
  if (detected) {
    return !detected.isNetwork;
  }
  return letter === 'C' || letter === 'D';
}

function scheduleBackgroundSync(): void {
  if (autoSyncTimer) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
  if (!isNetworkVaultActive()) {
    return;
  }
  const minutes = Math.max(1, store.getSettings().autoSyncIntervalMinutes || 5);
  autoSyncTimer = setInterval(() => {
    const netRoot = vault.getNetworkRoot();
    if (!isQuitting && isNetworkUsable() && !isPathOnLocalSystemDrive(netRoot)) {
      syncAllAccounts().catch(() => {});
    }
  }, minutes * 60 * 1000);
}

function loadAppIconImage(): Electron.NativeImage {
  const candidates = [
    path.join(app.getAppPath(), 'build', 'icon.png'),
    path.join(process.resourcesPath || '', 'build', 'icon.png')
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const img = nativeImage.createFromPath(candidate);
      if (!img.isEmpty()) return img;
    } catch {
      // try next
    }
  }
  return nativeImage.createEmpty();
}

function createTray(): void {
  if (tray) return;
  const baseIcon = loadAppIconImage();
  const icon = baseIcon.isEmpty()
    ? baseIcon
    : baseIcon.resize({ width: 16, height: 16, quality: 'best' });

  tray = new Tray(icon);
  tray.setToolTip('Sage Social — Quản lý đa tài khoản mạng xã hội');
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  const menu = Menu.buildFromTemplate([
    {
      label: 'Mở Sage Social',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      }
    },
    {
      label: 'Đồng bộ ngay lên ổ đĩa Network',
      click: () => {
        if (isNetworkVaultActive()) {
          syncAllAccounts().catch(() => {});
        } else {
          mainWindow?.show();
          mainWindow?.focus();
          sendToRenderer('sage:event-toast', {
            kind: 'info',
            text: 'Ổ đĩa Network hiện đang tắt (dữ liệu đang lưu cục bộ an toàn).'
          });
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Thoát hoàn toàn (Lưu dữ liệu)',
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
  tray.setContextMenu(menu);
}

async function createMainWindow(): Promise<void> {
  const chromiumVersion = process.versions.chrome || '134.0.0.0';

  store = new AppStore(activeDataRoot, chromiumVersion);
  await store.load();

  if (bootStorageConfigured) {
    const cur = store.getSettings();
    if (!cur.storageConfigured || cur.dataStoragePath !== activeDataRoot) {
      await store.updateSettings({
        storageConfigured: true,
        dataStoragePath: activeDataRoot
      });
    }
  }

  const movedToApp = await store.upgradeAccounts((await detectDesktopApps())['wa-app']);

  const settings = store.getSettings();
  nativeTheme.themeSource = settings.theme;
  nativeTheme.on('updated', () => {
    viewManager?.applyTheme();
    sendToRenderer('sage:event-system-theme', nativeTheme.shouldUseDarkColors ? 'dark' : 'light');
  });
  powerMonitor.on('suspend', () => networkHealth.suspend());
  powerMonitor.on('resume', () => networkHealth.resume());
  vault = new NetworkVaultService({
    localRuntimeRoot: path.join(activeDataRoot, 'profiles-runtime'),
    localDownloadFallbackRoot: path.join(activeDataRoot, 'downloads'),
    networkRoot: settings.networkVaultEnabled ? settings.networkVaultPath : '',
    maxSnapshots: settings.maxSnapshotsPerAccount
  });
  await completeLocalMove();

  vaultStatus = settings.networkVaultEnabled
    ? {
        enabled: true,
        configured: Boolean(settings.networkVaultPath),
        networkPath: settings.networkVaultPath,
        reachable: false,
        state: settings.networkVaultPath ? 'offline' : 'unconfigured',
        pendingAccounts: [],
        detectedDrives: [],
        message: 'Đang kiểm tra kết nối ổ đĩa Network...'
      }
    : buildLocalModeVaultStatus();

  networkGate =
    !storageSetup.required && settings.networkVaultEnabled
      ? {
          mode: 'checking',
          networkPath: settings.networkVaultPath,
          reason: 'Đang kiểm tra kết nối đến ổ đĩa Network...',
          retrying: true,
          detectedDrives: []
        }
      : {
          mode: 'connected',
          networkPath: '',
          reason: '',
          retrying: false,
          detectedDrives: []
        };

  sessionManager = new SessionManager(store, vault);
  sessionManager.setDownloadSavedListener((info) => {
    sendToRenderer('sage:event-toast', {
      kind: 'success',
      text: info.isNetwork
        ? `Đã lưu "${info.fileName}" vào ổ Network`
        : `Đã tải "${info.fileName}", sẽ tự chuyển lên ổ Network khi có kết nối`
    });
  });
  sessionManager.setDownloadFailedListener((info) => {
    sendToRenderer('sage:event-toast', {
      kind: 'warning',
      text: info.reason
    });
  });
  sessionManager.setNetworkErrorListener(() => networkHealth.reportIoFailure());
  sessionManager.setNetworkUpCheck(isNetworkUsable);

  sessionManager.setScreenPickerHandler(async (req: ScreenPickerRequest) => {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      storageSetup.required ||
      (isNetworkVaultActive() && networkGate.mode !== 'connected')
    ) {
      return null;
    }
    clearAllPendingScreenPickers();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    sendToRenderer('sage:event-screen-picker', req);
    return new Promise<{ sourceId: string; withAudio: boolean } | null>((resolve) => {
      pendingScreenPickers.set(req.requestId, resolve);
    });
  });

  const appIcon = loadAppIconImage();

  mainWindow = new BrowserWindow({
    width: 1420,
    height: 880,
    minWidth: 1020,
    minHeight: 660,
    ...(process.platform === 'win32'
      ? {
          titleBarStyle: 'hidden',
          backgroundColor: '#00000000',
          // Windows 11 Mica Alt ('tabbed') samples the desktop wallpaper once in DWM (zero
          // per-frame desktop capture/blur contention with Zalo.exe & WebContentsView scrolling),
          // while pairing richly with Sage Social's Liquid Glass surfaces in Dark & Light modes.
          backgroundMaterial: 'tabbed'
        }
      : {
          frame: false,
          titleBarStyle: 'hidden',
          backgroundColor: '#090d1a'
        }),
    roundedCorners: true,
    icon: appIcon.isEmpty() ? undefined : appIcon,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  viewManager = new ViewManager({
    mainWindow,
    store,
    sessionManager,
    vault,
    accountPreloadPath: resolveAccountPreloadPath(path.join(__dirname, '../preload')),
    onStatusChanged: (status) => sendToRenderer('sage:event-account-status', status),
    onFindResult: (result) => sendToRenderer('sage:event-find-result', result),
    onPageLoaded: (accountId) => avatarService.pageLoaded(accountId),
    onPageOpened: (accountId) => webAlerts.restarted(accountId),
    onTitle: (accountId, title, unread) => webAlerts.titleChanged(accountId, title, unread),
    onShortcut: (action) => {
      if (action.type === 'toggle-find' && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.focus();
      }
      sendToRenderer('sage:event-shortcut', action);
    },
    onGoogleSignIn: (accountId) => void browserSignIn.start(accountId, true)
  });

  nativeZaloManager = new NativeZaloManager({
    mainWindow,
    store,
    vault,
    onStatusPatch: (accountId, patch) => {
      viewManager.updateSyncStatus(accountId, patch);
    }
  });

  desktopApps = new DesktopAppManager({
    mainWindow,
    store,
    getHome: (accountId) => vault.getLocalAppHome(accountId),
    onStatusPatch: (accountId, patch) => {
      viewManager.updateSyncStatus(accountId, patch);
      // Telegram also counts what is muted, so only its own pop-ups tell what is news.
      const isTelegram = store.getAccountById(accountId)?.variantId === 'tg-app';
      if (patch.title && !isTelegram) {
        webAlerts.titleChanged(accountId, patch.title, patch.unreadCount ?? 0);
      }
    },
    onWantsAttention: showAccount
  });

  const isDoNotDisturb = (): boolean => Boolean(getAppHost()?.isDoNotDisturb?.());
  const mayUsePopups = (): boolean =>
    store.getSettings().alertsInDoNotDisturb && !getAppHost()?.isPresenting?.();
  const popups = new AlertPopups({
    preloadPath: path.join(__dirname, '../preload/popupPreload.js'),
    isStill: () => store.getSettings().liquidStretchIntensity === 'off'
  });
  mainWindow.on('closed', () => popups.close());
  notifier = new AccountNotifier({
    tempDir: path.join(app.getPath('temp'), 'sage-social-notifications'),
    getAccount: (accountId) => store.getAccountById(accountId),
    isInFront: isAccountInFront,
    openAccount: showAccount,
    drawPicture: async (who) =>
      mainWindow && !mainWindow.isDestroyed()
        ? drawAccountPicture(mainWindow.webContents, who)
        : null,
    drawMark: async (platform) =>
      mainWindow && !mainWindow.isDestroyed()
        ? platformMark(mainWindow.webContents, platform)
        : null,
    popups,
    mayUsePopups,
    isDoNotDisturb,
    drawAttention: () => {
      if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
        mainWindow.flashFrame(true);
      }
    }
  });
  webAlerts = new WebAlerts({
    notifier,
    getAccount: (accountId) => store.getAccountById(accountId),
    accountOf: (page) => viewManager.accountOf(page),
    pageOf: (accountId) => viewManager.getWebContents(accountId),
    isInFront: isAccountInFront
  });
  appAlerts = new AppAlerts({
    notifier,
    runningZalos: () => nativeZaloManager.getRunning(),
    runningTelegrams: () => desktopApps.getRunning('tg-app'),
    accountsUsing: (variantId) =>
      store.getAccounts().flatMap((account) => (account.variantId === variantId ? [account.id] : [])),
    isInFront: isAccountInFront,
    canShow: () => !isDoNotDisturb() || mayUsePopups()
  });
  appAlerts.start();

  browserSignIn = new BrowserSignIn({
    tempDir: app.getPath('temp'),
    getAccount: (accountId) => store.getAccountById(accountId),
    getSession: async (account) => (await sessionManager.ensureSession(account)).session,
    reopen: (account, localStorage) => viewManager.reopenSignedIn(account, localStorage),
    onState: (state) => {
      sendToRenderer('sage:event-browser-sign-in', state);
      if (!state && !isQuitting && mainWindow && !mainWindow.isDestroyed()) mainWindow.focus();
    },
    onToast: (kind, text) => sendToRenderer('sage:event-toast', { kind, text })
  });

  avatarService = new AvatarService({
    store,
    getWebContents: (accountId) => viewManager.getWebContents(accountId),
    getZaloProfileHome: (accountId) => nativeZaloManager.getProfileHome(accountId),
    getFormerWebSession: async (account) => {
      const profile = path.join(vault.getLocalProfileDir(account.id), 'IndexedDB');
      if (!hasEnteredWorkspace || transferActive || !fs.existsSync(profile)) return null;
      return (await sessionManager.ensureSession(account)).session;
    },
    onChanged: () => {
      sendToRenderer('sage:event-accounts', store.getAccounts());
      for (const { id } of store.getAccounts()) void notifier.preparePicture(id);
      // Other PCs read the account list, pictures included, from the Network Drive.
      if (isNetworkUsable() && !transferActive) {
        void vault.writeVaultManifest(store.getAccounts()).catch(() => {});
      }
    }
  });
  avatarService.start();

  storageMode = new StorageModeSwitcher({
    store,
    vault,
    sessionManager,
    viewManager,
    nativeZaloManager,
    desktopApps,
    getDataDir: () => store.getSettings().dataStoragePath || activeDataRoot,
    pauseSync: async () => {
      await browserSignIn.cancel();
      transferActive = true;
      syncBlockedState();
      stopNetworkBackgroundTimers();
      await syncAllInFlight?.catch(() => {});
    },
    applyMode: async (useNetwork, networkPath) => {
      transferActive = false;
      syncBlockedState();
      await setNetworkVaultEnabled(useNetwork, networkPath);
      void runBackgroundAccounts();
    },
    resumePreviousMode: async () => {
      transferActive = false;
      if (isQuitting) return;
      syncBlockedState();
      const access = isNetworkVaultActive()
        ? await probeVault({ deep: false, timeoutMs: 6_000 })
        : null;
      await enterOrResumeWorkspace(false, { networkDown: access?.reachable === false });
      void runBackgroundAccounts();
    },
    onProgress: (progress) => sendToRenderer('sage:event-transfer', progress)
  });

  syncBlockedState();

  registerIpcHandlers({
    mainWindow,
    store,
    vault,
    sessionManager,
    viewManager,
    nativeZaloManager,
    desktopApps,
    avatarService,
    browserSignIn,
    notifier,
    activateSelectedAccount,
    runBackgroundAccounts,
    getVaultStatus: () => vaultStatus,
    getNetworkGate: () => networkGate,
    getStorageSetup: () => storageSetup,
    configureStorage,
    setNetworkVaultEnabled,
    reconnectNetwork: () => verifyOrReconnectNetwork(true),
    workWithoutNetwork,
    storageMode,
    quitApplication: () => {
      isQuitting = true;
      app.quit();
    },
    refreshVaultStatus,
    syncAccount: syncSingleAccount,
    syncAllAccounts,
    rescheduleAutoSync: scheduleBackgroundSync,
    resolveScreenPicker: (requestId, selection) => {
      const resolver = pendingScreenPickers.get(requestId);
      if (resolver) {
        pendingScreenPickers.delete(requestId);
        resolver(selection);
      }
    }
  });

  mainWindow.on('maximize', () => sendToRenderer('sage:event-window-maximized', true));
  mainWindow.on('unmaximize', () => sendToRenderer('sage:event-window-maximized', false));
  mainWindow.on('focus', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.flashFrame(false);
      const activeId = store.getActiveAccountId();
      if (activeId) notifier.clear(activeId);
    }
  });
  mainWindow.on('closed', () => {
    clearAllPendingScreenPickers();
  });

  mainWindow.on('close', (event) => {
    const canHideToTray =
      !isQuitting &&
      hasEnteredWorkspace &&
      !storageSetup.required &&
      (!isNetworkVaultActive() || networkGate.mode === 'connected') &&
      store.getSettings().minimizeToTray;

    if (canHideToTray) {
      event.preventDefault();
      mainWindow?.hide();
      createTray();
    } else {
      isQuitting = true;
    }
  });

  mainWindow.once('ready-to-show', async () => {
    mainWindow?.show();
    createTray();
    await nativeZaloManager.detectZaloInstallation(store.getSettings().zaloExecutablePath);

    // Detect local drives quickly (C:, D:, ...) for First-Run setup & Settings
    cachedLocalDrives = await detectLocalStorageDrives().catch(() => []);
    pushStorageSetup({
      ...storageSetup,
      localDrives: cachedLocalDrives,
      networkDrives: cachedDrives
    });

    // Detect mapped Network Drives asynchronously in background (never blocks startup)
    void refreshNetworkDrives();

    if (movedToApp) {
      sendToRenderer('sage:event-toast', {
        kind: 'info',
        text: `${movedToApp.name} giờ mở bằng ứng dụng WhatsApp. Muốn dùng lại bản web, đổi Kiểu mở trong cấu hình tài khoản.`
      });
    }
    if (startupWarning) {
      sendToRenderer('sage:event-toast', { kind: 'warning', text: startupWarning });
      startupWarning = '';
    }

    if (storageSetup.required) {
      // Wait for user to choose Drive C: or D: (and optional Network Vault) on first launch
      const legacyData = await findLegacyPrismData(app.getPath('exe'));
      if (legacyData) pushStorageSetup({ ...storageSetup, legacyData });
      return;
    }

    if (isNetworkVaultActive()) {
      await verifyOrReconnectNetwork(false);
    } else {
      pushVaultStatus(buildLocalModeVaultStatus());
      await enterOrResumeWorkspace(false);
    }
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

/**
 * Ends the final sync when the share stops answering for good, so closing the app never hangs.
 * What is missing stays in the local copies and is uploaded at the next start.
 */
async function waitForShareLoss(finished: () => boolean): Promise<void> {
  let failures = 0;
  while (!finished() && failures < 3) {
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    const access = await vault.isReachable(9_000, { deep: false });
    failures = access.reachable ? 0 : failures + 1;
  }
}

let shutdownInProgress = false;
app.on('before-quit', (event) => {
  isQuitting = true;
  if (shutdownInProgress) return;
  event.preventDefault();
  shutdownInProgress = true;

  (async () => {
    try {
      const knownOffline = networkHealth.isRunning() && networkHealth.getState() === 'offline';
      storageMode?.cancel();
      void browserSignIn?.cancel();
      stopNetworkBackgroundTimers();
      clearAllPendingScreenPickers();

      if (syncAllInFlight) {
        await Promise.race([
          syncAllInFlight.catch(() => {}),
          new Promise<void>((r) => setTimeout(r, 15_000))
        ]);
      }

      const netEnabled = isNetworkVaultActive();
      const netRoot = netEnabled ? vault?.getNetworkRoot() || '' : '';
      let access = netRoot
        ? await vault.isReachable(knownOffline ? 3_000 : 6_000)
        : { reachable: false, writable: false };
      if (netRoot && !knownOffline && !access.reachable) access = await vault.isReachable(6_000);
      const canSyncToNetwork =
        netEnabled &&
        !transferActive &&
        networkGate.mode === 'connected' &&
        Boolean(netRoot) &&
        access.reachable &&
        access.writable &&
        !isPathOnLocalSystemDrive(netRoot);

      if (canSyncToNetwork) {
        sendToRenderer(
          'sage:event-shutdown-progress',
          'Đang lưu an toàn phiên Zalo & dữ liệu chat lên ổ đĩa Network...'
        );
      }

      avatarService?.stop();
      appAlerts?.stop();

      // 1. Export portable cookies while Chromium sessions are still active (only if Network Vault is enabled & online)
      const accounts = store?.getAccounts() || [];
      const preferDirectNetwork =
        netEnabled && store?.getSettings().directNetworkZalo === true;
      const cookieSnapshots = new Map<
        string,
        Awaited<ReturnType<SessionManager['exportPortableCookies']>>
      >();
      if (canSyncToNetwork) {
        for (const acc of accounts) {
          if (accountKind(acc) !== 'web') continue;
          const cookies = await sessionManager.exportPortableCookies(acc.id);
          cookieSnapshots.set(acc.id, cookies);
        }
      }

      // 2. Gracefully close every real Zalo.exe (WM_CLOSE -> SQLite flush) and destroy WebContentsViews.
      //    The other apps get their windows back first: Windows would destroy them with ours.
      await desktopApps?.closeAllForShutdown();
      if (nativeZaloManager) {
        await nativeZaloManager.closeAllForShutdown();
      }
      if (viewManager) {
        await viewManager.destroyAllViewsForShutdown();
      }

      // 3. Final atomic sync strictly to Network Vault when enabled & online
      if (canSyncToNetwork) {
        const finalSync = async (): Promise<void> => {
          for (const acc of accounts.filter(isSyncedAccount)) {
            const isNative = accountKind(acc) === 'zalo-pc';
            const res = isNative
              ? await vault.syncNativeZaloToNetwork(acc, undefined, true, preferDirectNetwork)
              : await vault.syncProfileToNetwork(acc, cookieSnapshots.get(acc.id));
            if (res.success) {
              await store.updateAccountSyncMeta(acc.id, res.revision, res.syncedAt);
            }
            await vault.releaseProfileLock(acc.id);
          }
          await vault.writeVaultManifest(store.getAccounts()).catch(() => {});
        };
        let finished = false;
        await Promise.race([
          finalSync().finally(() => {
            finished = true;
          }),
          waitForShareLoss(() => finished)
        ]);
      }
    } catch {
      // Ensure app always exits cleanly
    } finally {
      tray?.destroy();
      app.exit(0);
    }
  })();
});

app.whenReady().then(async () => {
  if (!gotSingleInstanceLock) return;
  await createMainWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
