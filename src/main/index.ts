import path from 'node:path';
import { app, BrowserWindow, Menu, nativeImage, nativeTheme, Tray } from 'electron';
import type {
  ConfigureStorageInput,
  ConfigureStorageResult,
  LocalDriveOption,
  NetworkDriveOption,
  NetworkGateState,
  ScreenPickerRequest,
  StorageSetupState,
  VaultStatusSummary
} from '@shared/types';
import { registerIpcHandlers } from './ipc';
import { AppStore } from './services/appStore';
import { NativeZaloManager } from './services/nativeZaloManager';
import {
  detectLocalStorageDrives,
  detectWindowsNetworkDrives,
  suggestDefaultVaultPath
} from './services/networkDrive';
import { NetworkVaultService } from './services/networkVault';
import { SessionManager } from './services/sessionManager';
import {
  getBootstrapConfigPath,
  isStoragePathAccessibleSync,
  readStorageBootstrapSync,
  validateStorageTargetPath,
  writeStorageBootstrap
} from './services/storageBootstrap';
import { resolveAccountPreloadPath, ViewManager } from './services/viewManager';

// Read lightweight storage bootstrap pointer BEFORE app.whenReady() so Electron's own
// userData / sessionData live on the user's chosen drive (Drive C:, Drive D:, or custom)
// on every launch after initial setup. On first launch, the app opens the First-Run Storage
// Setup screen so the user explicitly chooses Drive C: or Drive D: (with Network Drive optional).
const bootstrapConfigPath = getBootstrapConfigPath(app.getPath('appData'));
let bootStorageConfigured = false;
let bootStorageMissingReason = '';
let activeDataRoot = app.getPath('userData');

(function applyInitialStorageBootstrap(): void {
  const boot = readStorageBootstrapSync(bootstrapConfigPath);
  if (!boot || !boot.initialized || !boot.dataStoragePath) {
    return;
  }

  if (isStoragePathAccessibleSync(boot.dataStoragePath)) {
    app.setPath('userData', boot.dataStoragePath);
    app.setPath('sessionData', boot.dataStoragePath);
    activeDataRoot = boot.dataStoragePath;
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
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport');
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
let healthTimer: NodeJS.Timeout | null = null;
let startupRetryTimer: NodeJS.Timeout | null = null;
let hasEnteredWorkspace = false;
let networkCheckInFlight = false;
let healthCheckInFlight = false;
let syncAllInFlight: Promise<VaultStatusSummary> | null = null;
let consecutiveHealthFailures = 0;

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
    storageSetup.required || (isNetworkVaultActive() && networkGate.mode !== 'connected');
  if (blocked) {
    clearAllPendingScreenPickers();
  }
  viewManager?.setNetworkBlocked(blocked);
  nativeZaloManager?.setNetworkBlocked(blocked);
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
  if (healthTimer) {
    clearInterval(healthTimer);
    healthTimer = null;
  }
  consecutiveHealthFailures = 0;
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

function enterMidSessionDisconnected(reason?: string): void {
  if (!isNetworkVaultActive()) {
    return;
  }
  if (networkGate.mode === 'disconnected' || networkGate.mode === 'startup-blocked') {
    return;
  }
  const netPath = vault.getNetworkRoot();
  const msg =
    reason ||
    `Mất kết nối đến ổ đĩa Network (${netPath || 'chưa cấu hình'}). Vui lòng kiểm tra kết nối mạng và bấm Reconnect.`;

  vaultStatus = {
    ...vaultStatus,
    enabled: true,
    configured: Boolean(netPath),
    networkPath: netPath,
    reachable: false,
    state: netPath ? 'offline' : 'unconfigured',
    message: msg
  };
  viewManager?.setAllSyncState(netPath ? 'offline' : 'unconfigured');
  sendToRenderer('sage:event-vault-status', vaultStatus);

  pushNetworkGate({
    mode: 'disconnected',
    networkPath: netPath,
    reason: msg,
    retrying: false,
    disconnectedAt: new Date().toISOString(),
    lastCheckedAt: new Date().toISOString(),
    detectedDrives: cachedDrives
  });
}

async function enterOrResumeWorkspace(notifyReconnect = false): Promise<void> {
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
    await vault.ensureVaultInitialized().catch(() => {});
  }

  const activeId = store.getActiveAccountId();
  if (firstEntry) {
    if (activeId) {
      await activateSelectedAccount(activeId);
    }
    viewManager.warmKeepAliveAccounts().catch(() => {});
    if (netEnabled) {
      scheduleBackgroundSync();
      startNetworkHealthWatcher();
    }
  } else {
    if (activeId) {
      await activateSelectedAccount(activeId);
    }
    if (netEnabled) {
      scheduleBackgroundSync();
      startNetworkHealthWatcher();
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
    vaultStatus = buildLocalModeVaultStatus();
    sendToRenderer('sage:event-vault-status', vaultStatus);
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
      void detectWindowsNetworkDrives()
        .then((drives) => {
          cachedDrives = drives;
          vaultStatus = { ...vaultStatus, detectedDrives: drives };
          sendToRenderer('sage:event-vault-status', vaultStatus);
          if (networkGate.mode !== 'connected') {
            networkGate = { ...networkGate, detectedDrives: drives };
            sendToRenderer('sage:event-network-gate', networkGate);
          }
        })
        .catch(() => {});
    }

    const nowIso = new Date().toISOString();

    if (!netPath) {
      const msg =
        'Ổ đĩa Network đang được bật nhưng chưa chọn thư mục Vault. Hãy chọn ổ đĩa Network hoặc tắt tùy chọn này để dùng lưu cục bộ.';
      vaultStatus = {
        enabled: true,
        configured: false,
        networkPath: '',
        reachable: false,
        state: 'unconfigured',
        lastGlobalSyncAt: vaultStatus.lastGlobalSyncAt,
        pendingAccounts: Array.from(pendingSyncAccounts),
        detectedDrives: cachedDrives,
        message: msg
      };
      sendToRenderer('sage:event-vault-status', vaultStatus);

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

    const access = await vault.isReachable(2000);
    if (access.reachable && access.writable) {
      const wasBlocked = networkGate.mode !== 'connected';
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
      sendToRenderer('sage:event-vault-status', vaultStatus);

      if (wasBlocked || !hasEnteredWorkspace) {
        await enterOrResumeWorkspace(hasEnteredWorkspace && wasBlocked);
      } else {
        scheduleBackgroundSync();
        startNetworkHealthWatcher();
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
    sendToRenderer('sage:event-vault-status', vaultStatus);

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

  let migratedFiles = 0;
  let migratedBytes = 0;

  try {
    if (wasConfigured && pathChanged) {
      await nativeZaloManager.closeAllActiveInstances();
      await viewManager.destroyAllViewsForShutdown();
      for (const acc of store.getAccounts()) {
        sessionManager.releaseSessionReference(acc.id);
      }

      if (input.migrateExisting !== false) {
        const mig = await vault.migrateLocalStorageData(currentDataDir, targetDir);
        migratedFiles = mig.copiedFiles;
        migratedBytes = mig.totalBytes;
      }
    }

    await writeStorageBootstrap(bootstrapConfigPath, targetDir);

    const { adoptedExistingAccounts } = await store.relocate(targetDir, {
      adoptExistingIfPresent: !wasConfigured,
      overrideSettings: {
        dataStoragePath: targetDir,
        storageConfigured: true,
        networkVaultEnabled: nextNetEnabled,
        networkVaultPath: nextNetPath
      }
    });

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
      vaultStatus = buildLocalModeVaultStatus();
      sendToRenderer('sage:event-vault-status', vaultStatus);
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

async function setNetworkVaultEnabled(
  enabled: boolean,
  vaultPath?: string
): Promise<VaultStatusSummary> {
  const cleanedPath =
    typeof vaultPath === 'string' ? vaultPath.trim() : store.getSettings().networkVaultPath;
  const updated = await store.updateSettings({
    networkVaultEnabled: enabled,
    networkVaultPath: cleanedPath
  });
  sendToRenderer('sage:event-settings', updated);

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
  vaultStatus = buildLocalModeVaultStatus();
  viewManager?.setAllSyncState('unconfigured');
  sendToRenderer('sage:event-vault-status', vaultStatus);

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
    vaultStatus = buildLocalModeVaultStatus();
    sendToRenderer('sage:event-vault-status', vaultStatus);
    return vaultStatus;
  }

  const netPath = vault.getNetworkRoot();
  if (!netPath) {
    const suggested = suggestDefaultVaultPath(cachedDrives);
    vaultStatus = {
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
    };
    sendToRenderer('sage:event-vault-status', vaultStatus);
    return vaultStatus;
  }

  const access = await vault.isReachable(2000);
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
  }

  sendToRenderer('sage:event-vault-status', vaultStatus);
  return vaultStatus;
}

async function activateSelectedAccount(accountId: string | null): Promise<void> {
  if (storageSetup.required || (isNetworkVaultActive() && networkGate.mode !== 'connected')) {
    return;
  }
  const account = accountId ? store.getAccountById(accountId) || null : null;
  if (account && nativeZaloManager.isManagedNativeAccount(account)) {
    await viewManager.activateAccount(null);
    await nativeZaloManager.activateAccount(account);
  } else {
    await nativeZaloManager.activateAccount(null);
    await viewManager.activateAccount(accountId);
  }
}

async function syncSingleAccount(
  accountId: string,
  forceSnapshot = false
): Promise<{ success: boolean; error?: string }> {
  const account = store.getAccountById(accountId);
  if (!account) return { success: false, error: 'Không tìm thấy tài khoản' };

  if (!isNetworkVaultActive() || networkGate.mode !== 'connected' || !vault.getNetworkRoot()) {
    viewManager.updateSyncStatus(accountId, {
      syncState: isNetworkVaultActive() && vault.getNetworkRoot() ? 'offline' : 'unconfigured'
    });
    return { success: false, error: 'Ổ đĩa Network chưa được bật hoặc chưa kết nối' };
  }

  const access = await vault.isReachable(2500);
  if (!access.reachable || !access.writable) {
    enterMidSessionDisconnected(access.error);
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
      chatDbBytes: result.chatDbBytes || metrics.chatDbBytes,
      mediaBytes: metrics.mediaBytes
    });
    return { success: true };
  }

  pendingSyncAccounts.add(accountId);
  const stillUp = await vault.isReachable(1200);
  if (!stillUp.reachable || !stillUp.writable) {
    enterMidSessionDisconnected(stillUp.error || result.error);
  } else {
    viewManager.updateSyncStatus(accountId, {
      syncState: 'error',
      lastSyncError: result.error
    });
  }
  return { success: false, error: result.error };
}

async function syncAllAccounts(forceSnapshot = false): Promise<VaultStatusSummary> {
  if (!isNetworkVaultActive() || networkGate.mode !== 'connected' || !vault.getNetworkRoot()) {
    return vaultStatus;
  }
  if (syncAllInFlight) {
    return syncAllInFlight;
  }

  const run = async (): Promise<VaultStatusSummary> => {
    const access = await vault.isReachable(2500);
    if (!access.reachable || !access.writable) {
      enterMidSessionDisconnected(access.error);
      return vaultStatus;
    }

    vaultStatus = {
      ...vaultStatus,
      enabled: true,
      state: 'syncing',
      message: 'Đang đồng bộ dữ liệu chat & phiên đăng nhập lên ổ đĩa Network...'
    };
    sendToRenderer('sage:event-vault-status', vaultStatus);

    const accounts = store.getAccounts();
    const ordered = [...accounts].sort((a, b) => {
      if (a.platform === 'zalo' && b.platform !== 'zalo') return -1;
      if (b.platform === 'zalo' && a.platform !== 'zalo') return 1;
      return 0;
    });

    let anyError = false;
    for (const acc of ordered) {
      if (!isNetworkVaultActive() || networkGate.mode !== 'connected') break;
      const res = await syncSingleAccount(acc.id, forceSnapshot);
      if (!res.success) anyError = true;
    }

    if (!isNetworkVaultActive() || networkGate.mode !== 'connected') {
      return vaultStatus;
    }

    await vault.writeVaultManifest(store.getAccounts()).catch(() => {});

    const nowIso = new Date().toISOString();
    const refreshed = await refreshVaultStatus(false);
    if (refreshed.reachable && !anyError) {
      vaultStatus = {
        ...refreshed,
        enabled: true,
        state: 'synced',
        lastGlobalSyncAt: nowIso,
        pendingAccounts: [],
        message: `Đã đồng bộ an toàn ${ordered.length} tài khoản lên ổ đĩa Network`
      };
      sendToRenderer('sage:event-vault-status', vaultStatus);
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
    if (
      !isQuitting &&
      isNetworkVaultActive() &&
      networkGate.mode === 'connected' &&
      netRoot &&
      !isPathOnLocalSystemDrive(netRoot)
    ) {
      syncAllAccounts().catch(() => {});
    }
  }, minutes * 60 * 1000);
}

function startNetworkHealthWatcher(): void {
  if (healthTimer) clearInterval(healthTimer);
  if (!isNetworkVaultActive()) {
    healthTimer = null;
    return;
  }

  let heartbeatTick = 0;
  healthTimer = setInterval(async () => {
    if (isQuitting || !hasEnteredWorkspace || !isNetworkVaultActive() || healthCheckInFlight) return;
    if (networkGate.mode !== 'connected') return;

    healthCheckInFlight = true;
    try {
      const netPath = vault.getNetworkRoot();
      if (!netPath) {
        enterMidSessionDisconnected('Đường dẫn ổ đĩa Network chưa được cấu hình');
        return;
      }

      const probeTimeout = syncAllInFlight ? 3000 : 1800;
      const access = await vault.isReachable(probeTimeout);
      if (!access.reachable || !access.writable) {
        consecutiveHealthFailures += 1;
        if (!syncAllInFlight || consecutiveHealthFailures >= 2) {
          consecutiveHealthFailures = 0;
          enterMidSessionDisconnected(access.error);
        }
        return;
      }
      consecutiveHealthFailures = 0;

      heartbeatTick = (heartbeatTick + 1) % 4;
      if (heartbeatTick === 0) {
        const activeIds = new Set([
          ...viewManager.getMountedAccountIds(),
          ...nativeZaloManager.getRunningAccountIds()
        ]);
        for (const id of activeIds) {
          await vault.acquireProfileLock(id).catch(() => {});
        }
      }
    } finally {
      healthCheckInFlight = false;
    }
  }, 5000);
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

  const settings = store.getSettings();
  nativeTheme.themeSource = settings.theme === 'light' ? 'light' : 'dark';
  vault = new NetworkVaultService({
    localRuntimeRoot: path.join(activeDataRoot, 'profiles-runtime'),
    localDownloadFallbackRoot: path.join(activeDataRoot, 'downloads'),
    networkRoot: settings.networkVaultEnabled ? settings.networkVaultPath : '',
    maxSnapshots: settings.maxSnapshotsPerAccount
  });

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
      text: `Đã lưu "${info.fileName}" vào ổ đĩa Network`
    });
  });
  sessionManager.setDownloadFailedListener((info) => {
    sendToRenderer('sage:event-toast', {
      kind: 'warning',
      text: info.reason
    });
  });
  sessionManager.setNetworkErrorListener((reason) => {
    enterMidSessionDisconnected(reason);
  });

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
    onShortcut: (action) => {
      if (action.type === 'toggle-find' && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.focus();
      }
      sendToRenderer('sage:event-shortcut', action);
    }
  });

  nativeZaloManager = new NativeZaloManager({
    mainWindow,
    store,
    vault,
    onStatusPatch: (accountId, patch) => {
      viewManager.updateSyncStatus(accountId, patch);
    }
  });

  syncBlockedState();

  registerIpcHandlers({
    mainWindow,
    store,
    vault,
    sessionManager,
    viewManager,
    nativeZaloManager,
    activateSelectedAccount,
    getVaultStatus: () => vaultStatus,
    getNetworkGate: () => networkGate,
    getStorageSetup: () => storageSetup,
    configureStorage,
    setNetworkVaultEnabled,
    reconnectNetwork: () => verifyOrReconnectNetwork(true),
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
    void detectWindowsNetworkDrives()
      .then((drives) => {
        cachedDrives = drives;
        storageSetup = { ...storageSetup, networkDrives: drives };
        sendToRenderer('sage:event-storage-setup', storageSetup);
        vaultStatus = { ...vaultStatus, detectedDrives: drives };
        sendToRenderer('sage:event-vault-status', vaultStatus);
        if (networkGate.mode !== 'connected') {
          networkGate = { ...networkGate, detectedDrives: drives };
          sendToRenderer('sage:event-network-gate', networkGate);
        }
      })
      .catch(() => {});

    if (storageSetup.required) {
      // Wait for user to choose Drive C: or D: (and optional Network Vault) on first launch
      return;
    }

    if (isNetworkVaultActive()) {
      await verifyOrReconnectNetwork(false);
    } else {
      vaultStatus = buildLocalModeVaultStatus();
      sendToRenderer('sage:event-vault-status', vaultStatus);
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

let shutdownInProgress = false;
app.on('before-quit', (event) => {
  isQuitting = true;
  if (shutdownInProgress) return;
  event.preventDefault();
  shutdownInProgress = true;

  (async () => {
    try {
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
      const access = netRoot
        ? await vault.isReachable(1500)
        : { reachable: false, writable: false };
      const canSyncToNetwork =
        netEnabled &&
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
          if (acc.platform === 'zalo' && acc.variantId === 'zalo-native') continue;
          const cookies = await sessionManager.exportPortableCookies(acc.id);
          cookieSnapshots.set(acc.id, cookies);
        }
      }

      // 2. Gracefully close every real Zalo.exe (WM_CLOSE -> SQLite flush) and destroy WebContentsViews
      if (nativeZaloManager) {
        await nativeZaloManager.closeAllForShutdown();
      }
      if (viewManager) {
        await viewManager.destroyAllViewsForShutdown();
      }

      // 3. Final atomic sync strictly to Network Vault when enabled & online
      if (canSyncToNetwork) {
        for (const acc of accounts) {
          const isNative = acc.platform === 'zalo' && acc.variantId === 'zalo-native';
          const res = isNative
            ? await vault.syncNativeZaloToNetwork(acc, undefined, true, preferDirectNetwork)
            : await vault.syncProfileToNetwork(acc, cookieSnapshots.get(acc.id));
          if (res.success) {
            await store.updateAccountSyncMeta(acc.id, res.revision, res.syncedAt);
          }
          await vault.releaseProfileLock(acc.id);
        }
        await vault.writeVaultManifest(store.getAccounts()).catch(() => {});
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
