import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { BrowserWindow, screen } from 'electron';
import { PLATFORM_SURFACES } from '@shared/surfaces';
import type {
  AccountRuntimeStatus,
  ResolvedTheme,
  SocialAccount,
  ViewportBounds,
  ZaloInstallInfo
} from '@shared/types';
import { readZaloTheme } from './zaloTheme';
import { parseUnreadCountFromTitle } from '@shared/unreadParser';
import type { RunningZalo } from './appAlerts';
import { getAppHost } from './appHost';
import { AppStore } from './appStore';
import { NetworkVaultService, slugifyAccountName } from './networkVault';
import {
  detachChildWindowToFloating,
  embedWindowAsChild,
  findChromeWindowByPids,
  focusNativeWindow,
  getWindowOwner,
  getWindowRect,
  getWindowTitle,
  getWindowVisibleRect,
  hideNativeWindow,
  isWindowAlive,
  isWindowMaximized,
  isWindowVisible,
  placeInStage,
  listWin32ProcessesByName,
  positionEmbeddedChild,
  readNativeWindowHandle,
  requestGracefulWindowClose
} from './win32Window';

const execFileAsync = promisify(execFile);

interface NativeZaloInstance {
  accountId: string;
  profileHome: string;
  pid: number;
  childProcess: ChildProcess | null;
  hwnd: number | null;
  detached: boolean;
  hiddenByHost: boolean;
  waking: boolean;
  lastWakeAttemptAt: number;
  lastTitle: string;
  lastEmbeddedBoundsKey: string;
  lastRegionKey: string;
  adopting: boolean;
  lastSyncStalled: boolean;
  /** Signature of the last uncorrectable drift (e.g. Zalo min-size > stage) so it isn't retried every tick */
  lastDriftSignature: string;
  /** Set while the window refuses the stage size (Zalo's login window); it is centred instead. */
  fixedSize: { width: number; height: number } | null;
  syncCheckInFlight: boolean;
  zlogScanCache: ZlogScanCache | null;
}

interface ZlogScanCache {
  size: number;
  mtimeMs: number;
  lastWaitingTs: number;
  lastResolvedTs: number;
}

const MONITOR_INTERVAL_MS = 600;
const SYNC_STALL_CHECK_EVERY_TICKS = 8; // ~4.8s

/**
 * Manages real native Zalo PC desktop app (`Zalo.exe`) instances — one completely
 * isolated profile home (`USERPROFILE`, `APPDATA`, `LOCALAPPDATA`) per account,
 * zero Sandboxie required, physically embedded INSIDE Sage Social's Liquid Glass stage
 * via Win32 `SetParent(WS_CHILD)`, with automatic PID/HWND re-adoption whenever Zalo
 * relaunches itself (such as right after QR code login).
 */
export class NativeZaloManager {
  private readonly mainWindow: BrowserWindow;
  private readonly store: AppStore;
  private readonly vault: NetworkVaultService;
  private readonly onStatusPatch: (
    accountId: string,
    patch: Partial<AccountRuntimeStatus>
  ) => void;

  private readonly instances = new Map<string, NativeZaloInstance>();
  private readonly launchingPromises = new Map<string, Promise<void>>();
  private activeAccountId: string | null = null;
  private currentStageBounds: ViewportBounds = { x: 88, y: 68, width: 1100, height: 740 };
  private overlayVisible = false;
  private networkBlocked = true;
  private cachedInstall: ZaloInstallInfo = {
    found: false,
    executablePath: '',
    versionLabel: ''
  };
  private monitorTimer: NodeJS.Timeout | null = null;
  private monitorTickCount = 0;
  private settledResyncTimers: NodeJS.Timeout[] = [];
  private displayMetricsListener: (() => void) | null = null;

  constructor(options: {
    mainWindow: BrowserWindow;
    store: AppStore;
    vault: NetworkVaultService;
    onStatusPatch: (accountId: string, patch: Partial<AccountRuntimeStatus>) => void;
  }) {
    this.mainWindow = options.mainWindow;
    this.store = options.store;
    this.vault = options.vault;
    this.onStatusPatch = options.onStatusPatch;

    this.bindMainWindowGeometryEvents();
    this.startMonitorLoop();
  }

  getInstallInfo(): ZaloInstallInfo {
    return this.cachedInstall;
  }

  async detectZaloInstallation(customOverride?: string): Promise<ZaloInstallInfo> {
    if (process.platform !== 'win32') {
      this.cachedInstall = { found: false, executablePath: '', versionLabel: '' };
      return this.cachedInstall;
    }

    const override = (customOverride ?? this.store.getSettings().zaloExecutablePath ?? '').trim();
    if (override && (await fileExists(override))) {
      this.cachedInstall = {
        found: true,
        executablePath: override,
        versionLabel: extractVersionLabel(override)
      };
      return this.cachedInstall;
    }

    const runningPath = await detectRunningZaloPath();
    if (runningPath && (await fileExists(runningPath))) {
      this.cachedInstall = {
        found: true,
        executablePath: runningPath,
        versionLabel: extractVersionLabel(runningPath)
      };
      return this.cachedInstall;
    }

    const localAppData = process.env.LOCALAPPDATA || '';
    const searchBases = [
      path.join(localAppData, 'Programs', 'Zalo'),
      'C:\\Program Files\\Zalo',
      'C:\\Program Files (x86)\\Zalo'
    ];

    for (const base of searchBases) {
      if (!(await fileExists(base))) continue;
      const versionDirs = await listValidVersionedZaloExes(base);
      if (versionDirs.length > 0) {
        const chosen = versionDirs[0];
        this.cachedInstall = {
          found: true,
          executablePath: chosen.exePath,
          versionLabel: chosen.version
        };
        return this.cachedInstall;
      }
      const rootExe = path.join(base, 'Zalo.exe');
      if (await fileExists(rootExe)) {
        this.cachedInstall = {
          found: true,
          executablePath: rootExe,
          versionLabel: 'Zalo PC'
        };
        return this.cachedInstall;
      }
    }

    this.cachedInstall = { found: false, executablePath: '', versionLabel: '' };
    return this.cachedInstall;
  }

  /** Every Zalo that has its window by now. */
  getRunning(): RunningZalo[] {
    return [...this.instances.values()].flatMap(({ accountId, pid, hwnd, profileHome }) =>
      hwnd ? [{ accountId, pid, hwnd, profileHome }] : []
    );
  }

  /** The user is working in this account's window. */
  isInFront(accountId: string): boolean {
    const hwnd = this.instances.get(accountId)?.hwnd;
    return Boolean(hwnd && getAppHost()?.isForegroundWindow(hwnd));
  }

  isManagedNativeAccount(account: SocialAccount | undefined): boolean {
    return Boolean(account && account.platform === 'zalo' && account.variantId === 'zalo-native');
  }

  setStageBounds(bounds: ViewportBounds): void {
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const next = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height)
    };
    const prev = this.currentStageBounds;
    const changed =
      prev.x !== next.x ||
      prev.y !== next.y ||
      prev.width !== next.width ||
      prev.height !== next.height;
    this.currentStageBounds = next;
    // The renderer re-sends identical stage bounds several times per layout pass
    // (ResizeObserver + rAF + 140ms + 320ms). Only force a native reposition on a real change;
    // the bounds-key de-dupe in syncActiveEmbeddedPosition handles the rest for free.
    this.syncActiveEmbeddedPosition(false, changed);
  }

  private hideManagedInstance(inst: NativeZaloInstance): void {
    inst.hiddenByHost = true;
    if (inst.hwnd && isWindowAlive(inst.hwnd)) {
      hideNativeWindow(inst.hwnd);
    }
  }

  private buildIsolatedZaloEnv(profileHome: string): NodeJS.ProcessEnv {
    const roamingDir = path.join(profileHome, 'AppData', 'Roaming');
    const localDir = path.join(profileHome, 'AppData', 'Local');
    const tempDir = path.join(profileHome, 'Temp');
    const parsedRoot = path.parse(profileHome).root;
    const homeDrive = parsedRoot.replace(/\\$/, '');
    const homePath = profileHome.slice(homeDrive.length) || '\\';

    return {
      ...process.env,
      USERPROFILE: profileHome,
      APPDATA: roamingDir,
      LOCALAPPDATA: localDir,
      TEMP: tempDir,
      TMP: tempDir,
      HOMEDRIVE: homeDrive,
      HOMEPATH: homePath
    };
  }

  /**
   * Officially wakes a Zalo PC instance whose window was hidden via its own `×` button
   * (`BrowserWindow.hide()` -> `WebContents::WasHidden()`).
   *
   * Calling raw Win32 `ShowWindow(SW_SHOW)` on a tray-hidden Electron window leaves
   * `document.visibilityState === "hidden"` and freezes the renderer UI. Triggering Zalo's
   * own `second-instance` handler with the exact isolated profile env makes Zalo execute
   * `mainWindow.show()` -> `WebContents::WasShown()`, restoring full interactivity cleanly.
   */
  private async wakeHiddenZaloInstance(inst: NativeZaloInstance): Promise<boolean> {
    if (inst.waking) return false;
    inst.waking = true;
    inst.lastWakeAttemptAt = Date.now();

    try {
      const install = this.cachedInstall.found
        ? this.cachedInstall
        : await this.detectZaloInstallation();
      if (!install.found) return false;

      const exePath = install.executablePath;
      const stub = spawn(exePath, [], {
        cwd: path.dirname(exePath),
        env: this.buildIsolatedZaloEnv(inst.profileHome),
        stdio: 'ignore',
        detached: false,
        windowsHide: true
      });
      stub.unref();

      const parentHwnd = this.getMainWindowHwnd();
      const deadline = Date.now() + 2600;
      while (Date.now() < deadline) {
        if (this.instances.get(inst.accountId) !== inst) return false;

        if (inst.hwnd && isWindowAlive(inst.hwnd) && isWindowVisible(inst.hwnd)) {
          inst.hiddenByHost = false;
          // Give Zalo's Electron main/renderer ~140ms to finish WasShown() + onActive
          await new Promise((r) => setTimeout(r, 140));
          return true;
        }

        // Handle case where Zalo created a fresh main window or relaunched after exit
        const livePid = findZaloMainPidByProfileHome(inst.profileHome) || inst.pid;
        const pids = new Set<number>([inst.pid, livePid]);
        const found = findChromeWindowByPids(pids, true, parentHwnd);
        if (found) {
          inst.pid = found.pid;
          inst.hwnd = found.hwnd;
          inst.lastTitle = found.title || inst.lastTitle;
          inst.hiddenByHost = false;
          await new Promise((r) => setTimeout(r, 140));
          return true;
        }

        await new Promise((r) => setTimeout(r, 80));
      }

      return Boolean(inst.hwnd && isWindowAlive(inst.hwnd) && isWindowVisible(inst.hwnd));
    } catch {
      return false;
    } finally {
      inst.waking = false;
    }
  }

  private async recoverTrayHiddenInstance(
    accountId: string,
    inst: NativeZaloInstance
  ): Promise<void> {
    const woke = await this.wakeHiddenZaloInstance(inst);
    if (this.instances.get(accountId) !== inst) return;

    if (woke && inst.hwnd && isWindowAlive(inst.hwnd)) {
      if (!inst.detached) {
        this.embedInstance(inst, true);
      } else {
        focusNativeWindow(inst.hwnd);
      }
      return;
    }

    // If Zalo exited or failed to wake cleanly, relaunch it transparently
    const acc = this.store.getAccountById(accountId);
    if (acc && this.activeAccountId === accountId && !this.networkBlocked) {
      await this.restartAccount(acc);
    }
  }

  setNetworkBlocked(blocked: boolean): void {
    this.networkBlocked = blocked;
    if (blocked) {
      for (const inst of this.instances.values()) {
        if (inst.hwnd && isWindowAlive(inst.hwnd)) {
          this.hideManagedInstance(inst);
        }
      }
      return;
    }

    if (
      this.activeAccountId &&
      !this.overlayVisible &&
      !this.mainWindow.isDestroyed() &&
      this.mainWindow.isVisible() &&
      !this.mainWindow.isMinimized()
    ) {
      const inst = this.instances.get(this.activeAccountId);
      if (inst && inst.hwnd && isWindowAlive(inst.hwnd)) {
        if (inst.detached) {
          inst.hiddenByHost = false;
          focusNativeWindow(inst.hwnd);
        } else {
          this.syncActiveEmbeddedPosition(false, true);
        }
      }
    }
  }

  setOverlayVisible(visible: boolean): void {
    this.overlayVisible = visible;
    if (!this.activeAccountId) return;
    const inst = this.instances.get(this.activeAccountId);
    if (!inst || !inst.hwnd || inst.detached) return;

    if (visible || this.networkBlocked) {
      this.hideManagedInstance(inst);
    } else if (
      !this.mainWindow.isDestroyed() &&
      this.mainWindow.isVisible() &&
      !this.mainWindow.isMinimized()
    ) {
      const mainFocused = this.mainWindow.isFocused();
      this.syncActiveEmbeddedPosition(mainFocused, true, false);
    }
  }

  async activateAccount(account: SocialAccount | null): Promise<void> {
    if (this.activeAccountId && this.activeAccountId !== account?.id) {
      const prev = this.instances.get(this.activeAccountId);
      if (prev && prev.hwnd && !prev.detached) {
        this.hideManagedInstance(prev);
      }
    }

    if (!account || !this.isManagedNativeAccount(account)) {
      this.activeAccountId = null;
      return;
    }

    this.activeAccountId = account.id;
    if (this.networkBlocked) {
      return;
    }
    await this.ensureLaunched(account);

    const inst = this.instances.get(account.id);
    if (inst && inst.hwnd && this.activeAccountId === account.id && !this.networkBlocked) {
      // If the user previously clicked Zalo's own `×` button (hiding it to tray),
      // wake it cleanly via Zalo's official `second-instance` handler before showing!
      if (!inst.hiddenByHost && !isWindowVisible(inst.hwnd)) {
        await this.wakeHiddenZaloInstance(inst);
        if (this.instances.get(account.id) !== inst || this.activeAccountId !== account.id) {
          return;
        }
      }

      if (inst.detached) {
        inst.hiddenByHost = false;
        focusNativeWindow(inst.hwnd);
      } else if (!this.overlayVisible) {
        const sizeDrifted =
          inst.lastRegionKey !==
          `${Math.round(this.currentStageBounds.width)},${Math.round(this.currentStageBounds.height)}`;
        const wasMaximized = isWindowMaximized(inst.hwnd);
        this.syncActiveEmbeddedPosition(true, true, wasMaximized);
        if (sizeDrifted || wasMaximized) {
          this.scheduleSettledResync(false);
        }
      }
    }
  }

  async ensureLaunched(
    account: SocialAccount,
    options?: { skipHydrate?: boolean }
  ): Promise<void> {
    if (this.networkBlocked) {
      return;
    }
    const existing = this.instances.get(account.id);
    if (existing && existing.hwnd && isWindowAlive(existing.hwnd)) {
      return;
    }

    const inflight = this.launchingPromises.get(account.id);
    if (inflight) {
      return inflight;
    }

    const task = this.launchInternal(account, Boolean(options?.skipHydrate))
      .catch((err: unknown) => {
        // Shown in the stage with a retry button instead of an endless spinner.
        this.onStatusPatch(account.id, {
          isNativeApp: true,
          loading: false,
          mounted: false,
          nativeError: err instanceof Error ? err.message : String(err)
        });
      })
      .finally(() => {
        this.launchingPromises.delete(account.id);
      });
    this.launchingPromises.set(account.id, task);
    return task;
  }

  private async launchInternal(account: SocialAccount, skipHydrate = false): Promise<void> {
    this.onStatusPatch(account.id, {
      isNativeApp: true,
      loading: true,
      mounted: false,
      nativeError: undefined,
      zaloSyncConfirmStalled: false
    });

    const install = this.cachedInstall.found
      ? this.cachedInstall
      : await this.detectZaloInstallation();

    if (!install.found) {
      this.onStatusPatch(account.id, {
        isNativeApp: true,
        loading: false,
        mounted: false,
        nativeError:
          'Không tìm thấy ứng dụng Zalo PC trên máy. Hãy cài Zalo PC hoặc chọn đường dẫn Zalo.exe trong Cài đặt.'
      });
      return;
    }

    // 1. Resolve live runtime home (user-chosen C:/D: folder by default, or Network Drive when enabled)
    const appSettings = this.store.getSettings();
    const preferDirectNetwork =
      appSettings.networkVaultEnabled && appSettings.directNetworkZalo === true;
    const { homeDir: profileHome, isDirectNetwork } =
      await this.vault.resolveNativeZaloRuntimeHome(account.id, preferDirectNetwork);

    // 2. Check if an isolated Zalo.exe for THIS EXACT profileHome is already running (e.g. post-relaunch)!
    const alreadyRunningPid = findZaloMainPidByProfileHome(profileHome);
    if (alreadyRunningPid) {
      const adopted = await this.adoptRunningPid(account, profileHome, alreadyRunningPid, null);
      if (adopted) return;
    }

    // 3. Hydrate from Network Vault if local ZaloData doesn't exist yet (unless explicitly reset)
    if (!skipHydrate) {
      const hydrate = await this.vault.hydrateNativeZaloProfile(account, profileHome);
      if (hydrate.conflict) {
        this.onStatusPatch(account.id, {
          hasConflict: true,
          conflictOwner: hydrate.conflict.machineName,
          syncState: 'conflict'
        });
      } else if (hydrate.hydrated || isDirectNetwork) {
        if (hydrate.hydrated) {
          await this.store.updateAccountSyncMeta(
            account.id,
            hydrate.revision,
            account.lastSyncedAt || new Date().toISOString()
          );
        }
        this.onStatusPatch(account.id, { syncState: 'synced' });
      }
    }

    const roamingDir = path.join(profileHome, 'AppData', 'Roaming');
    const localDir = path.join(profileHome, 'AppData', 'Local');
    const docsDir = path.join(profileHome, 'Documents');
    const downloadsDir = path.join(profileHome, 'Downloads');
    const tempDir = path.join(profileHome, 'Temp');

    await Promise.all([
      fs.mkdir(roamingDir, { recursive: true }),
      fs.mkdir(localDir, { recursive: true }),
      fs.mkdir(docsDir, { recursive: true }),
      fs.mkdir(downloadsDir, { recursive: true }),
      fs.mkdir(tempDir, { recursive: true })
    ]);

    // Configure received-files folder & disable global hotkeys so
    // Sage-managed Zalo NEVER conflicts with the standalone Zalo app on the user's PC!
    await this.configureZaloStorageAndIsolation(account, roamingDir);

    const exePath = install.executablePath;
    const child = spawn(exePath, [], {
      cwd: path.dirname(exePath),
      env: this.buildIsolatedZaloEnv(profileHome),
      stdio: 'ignore',
      detached: false
    });

    if (!child.pid) {
      this.onStatusPatch(account.id, {
        isNativeApp: true,
        loading: false,
        nativeError: `Không thể khởi chạy ${exePath}`
      });
      return;
    }

    const ok = await this.adoptRunningPid(account, profileHome, child.pid, child);
    if (!ok) {
      this.onStatusPatch(account.id, {
        isNativeApp: true,
        loading: false,
        mounted: false,
        nativeError:
          'Zalo PC chưa mở được cửa sổ chính. Thử chọn lại đường dẫn Zalo-xx.xx.xx\\Zalo.exe trong Cài đặt.'
      });
    }
  }

  private async adoptRunningPid(
    account: SocialAccount,
    profileHome: string,
    pid: number,
    childProcess: ChildProcess | null
  ): Promise<boolean> {
    const instance: NativeZaloInstance = {
      accountId: account.id,
      profileHome,
      pid,
      childProcess,
      hwnd: null,
      detached: false,
      hiddenByHost: false,
      waking: false,
      lastWakeAttemptAt: 0,
      lastTitle: 'Zalo',
      lastEmbeddedBoundsKey: '',
      lastRegionKey: '',
      adopting: true,
      lastSyncStalled: false,
      lastDriftSignature: '',
      fixedSize: null,
      syncCheckInFlight: false,
      zlogScanCache: null
    };
    this.instances.set(account.id, instance);

    if (childProcess) {
      childProcess.once('exit', () => {
        // CRITICAL: Zalo.exe calls app.relaunch() right after QR login or DB migration!
        // Instead of abandoning the relaunched window to float loose on the desktop,
        // wait briefly and automatically adopt the relaunched PID for this exact profileHome!
        if (this.instances.get(account.id) !== instance) return;
        if (instance.adopting) return;
        void this.tryAdoptRelaunchedInstance(account, instance);
      });
    }

    try {
      const hwnd = await this.waitForZaloMainWindow(pid, profileHome, 16000);
      if (!hwnd) {
        if (this.instances.get(account.id) === instance) {
          this.instances.delete(account.id);
        }
        return false;
      }

      // Update PID if Zalo already relaunched during initial startup
      const livePid = findZaloMainPidByProfileHome(profileHome) || pid;
      instance.pid = livePid;
      instance.hwnd = hwnd;
      instance.lastTitle = getWindowTitle(hwnd) || 'Zalo';

      this.embedInstance(instance);

      const roamingDir = path.join(profileHome, 'AppData', 'Roaming');
      const duplicateExternal = await this.checkExternalDuplicateZaloSession(roamingDir);

      this.onStatusPatch(account.id, {
        isNativeApp: true,
        mounted: true,
        loading: false,
        nativePid: instance.pid,
        nativeDetached: false,
        nativeError: undefined,
        externalDuplicateZalo: duplicateExternal,
        title: instance.lastTitle,
        unreadCount: parseUnreadCountFromTitle('zalo', instance.lastTitle)
      });
      void this.refreshSurface(account.id, profileHome);

      return true;
    } finally {
      instance.adopting = false;
    }
  }

  /**
   * Automatically recaptures a Zalo.exe instance when Zalo calls `app.relaunch()`
   * (e.g. immediately after scanning QR code to log in) so the new chat window
   * embeds seamlessly INSIDE Sage Social instead of floating out onto the desktop.
   */
  private async tryAdoptRelaunchedInstance(
    account: SocialAccount,
    prevInstance: NativeZaloInstance
  ): Promise<void> {
    if (prevInstance.adopting) return;
    prevInstance.adopting = true;

    try {
      for (let attempt = 0; attempt < 22; attempt += 1) {
        await new Promise((r) => setTimeout(r, 350));
        // If user deleted/restarted this account meanwhile, stop waiting
        if (this.instances.get(account.id) !== prevInstance) return;

        const newPid = await findZaloMainPidByProfileHome(prevInstance.profileHome);
        if (newPid && newPid !== prevInstance.pid) {
          const hwnd = await this.waitForZaloMainWindow(newPid, prevInstance.profileHome, 12000);
          if (hwnd && this.instances.get(account.id) === prevInstance) {
            prevInstance.pid = newPid;
            prevInstance.childProcess = null;
            prevInstance.hwnd = hwnd;
            prevInstance.lastEmbeddedBoundsKey = '';
            prevInstance.lastRegionKey = '';
            prevInstance.lastTitle = getWindowTitle(hwnd) || 'Zalo';

            if (!prevInstance.detached) {
              this.embedInstance(prevInstance);
            }

            const roamingDir = path.join(prevInstance.profileHome, 'AppData', 'Roaming');
            const duplicateExternal = await this.checkExternalDuplicateZaloSession(roamingDir);

            this.onStatusPatch(account.id, {
              isNativeApp: true,
              mounted: true,
              loading: false,
              nativePid: newPid,
              externalDuplicateZalo: duplicateExternal,
              title: prevInstance.lastTitle,
              unreadCount: parseUnreadCountFromTitle('zalo', prevInstance.lastTitle)
            });
            return;
          }
        }
      }

      // No relaunch appeared — Zalo genuinely closed
      if (this.instances.get(account.id) === prevInstance) {
        this.instances.delete(account.id);
        this.onStatusPatch(account.id, {
          isNativeApp: true,
          mounted: false,
          loading: false,
          nativePid: undefined
        });
      }
    } finally {
      prevInstance.adopting = false;
    }
  }

  private embedInstance(inst: NativeZaloInstance, fromDetached = false): void {
    if (!inst.hwnd || !isWindowAlive(inst.hwnd)) return;
    const parentHwnd = this.getMainWindowHwnd();
    if (!parentHwnd) return;

    this.clearSettledResyncTimers();
    const wasMaximized = isWindowMaximized(inst.hwnd);
    const wasVisibleBeforeEmbed = isWindowVisible(inst.hwnd);
    embedWindowAsChild(inst.hwnd, parentHwnd);
    // CRITICAL: `embedWindowAsChild` briefly calls `ShowWindow(SW_HIDE)` when flipping
    // `WS_EX_APPWINDOW -> WS_EX_TOOLWINDOW` (initial embed & every Detach -> Re-embed) so
    // Explorer removes the Taskbar button. Mark `hiddenByHost = true` whenever Sage itself
    // caused that hide so `syncActiveEmbeddedPosition` does NOT misdiagnose it as a Zalo `×`
    // tray-close and abort before repositioning/showing the window!
    if (wasVisibleBeforeEmbed && !isWindowVisible(inst.hwnd)) {
      inst.hiddenByHost = true;
    }
    inst.lastEmbeddedBoundsKey = '';
    inst.lastRegionKey = '';
    inst.lastDriftSignature = '';
    inst.fixedSize = null;

    if (
      !this.networkBlocked &&
      this.activeAccountId === inst.accountId &&
      !this.overlayVisible &&
      !this.mainWindow.isDestroyed() &&
      this.mainWindow.isVisible() &&
      !this.mainWindow.isMinimized()
    ) {
      // Single atomic show + Z-order raise + focus handoff. Only request a swapchain relayout
      // when transitioning out of maximized or detached state (Rust skips the 1px nudge whenever
      // the outer size actually changed, so normal detach->re-embed does zero double-resize!).
      this.syncActiveEmbeddedPosition(true, true, fromDetached || wasMaximized);

      // Single lightweight post-show settle verification (NO forceRelayout / NO 1px pulse):
      // corrects any 1-2px DWM inset difference once the window is visible, and ensures Zalo
      // stayed raised above Sage if the button-click mouseup raced with SetForegroundWindow.
      const accId = inst.accountId;
      const settleDelay = fromDetached ? 160 : 240;
      const t = setTimeout(() => {
        if (
          this.networkBlocked ||
          this.activeAccountId !== accId ||
          this.overlayVisible ||
          this.mainWindow.isDestroyed()
        ) {
          return;
        }
        const live = this.instances.get(accId);
        if (!live || !live.hwnd || live.detached || !isWindowAlive(live.hwnd)) return;
        const stillNeedsFocus = fromDetached && this.mainWindow.isFocused();
        this.syncActiveEmbeddedPosition(stillNeedsFocus, true, false);
      }, settleDelay);
      this.settledResyncTimers.push(t);
    } else {
      this.hideManagedInstance(inst);
    }
  }

  async toggleDetached(accountId: string): Promise<boolean> {
    const inst = this.instances.get(accountId);
    const acc = this.store.getAccountById(accountId);

    // If user closed Zalo completely while detached and now clicks "Gắn lại", relaunch cleanly!
    if (!inst || !inst.hwnd || !isWindowAlive(inst.hwnd)) {
      this.onStatusPatch(accountId, { nativeDetached: false });
      if (acc && !this.networkBlocked) {
        await this.ensureLaunched(acc);
      }
      return false;
    }

    const nextDetached = !inst.detached;
    if (nextDetached) {
      // If Zalo was hidden via its own `×` before detaching, wake it officially first
      if (!inst.hiddenByHost && !isWindowVisible(inst.hwnd)) {
        await this.wakeHiddenZaloInstance(inst);
      }
      inst.detached = true;
      inst.hiddenByHost = false;
      inst.lastDriftSignature = '';
      this.clearSettledResyncTimers();
      detachChildWindowToFloating(inst.hwnd);
      this.onStatusPatch(accountId, { nativeDetached: true });
      return true;
    }

    // Re-embedding ("Gắn lại"): if user clicked `×` on the detached Zalo window, Zalo hid
    // itself via BrowserWindow.hide() (setting Chromium WebContents::WasHidden()).
    // Flip WS_EX_TOOLWINDOW + owner + stage bounds WHILE IT IS STILL HIDDEN, then wake via
    // Zalo's official `second-instance` handler so WebContents::WasShown() runs cleanly into
    // `.shell-stage` with ZERO post-wake SW_HIDE flash or double-hide freeze!
    const wasHiddenByZalo = !inst.hiddenByHost && !isWindowVisible(inst.hwnd);
    if (wasHiddenByZalo) {
      const parentHwnd = this.getMainWindowHwnd();
      if (parentHwnd) {
        embedWindowAsChild(inst.hwnd, parentHwnd);
        const bounds = this.mainWindow.getContentBounds();
        const scale = screen.getDisplayMatching(bounds).scaleFactor || 1;
        positionEmbeddedChild(
          inst.hwnd,
          parentHwnd,
          Math.round(this.currentStageBounds.x * scale),
          Math.round(this.currentStageBounds.y * scale),
          Math.round(this.currentStageBounds.width * scale),
          Math.round(this.currentStageBounds.height * scale),
          scale,
          false,
          false,
          true,
          false
        );
      }
      const woke = await this.wakeHiddenZaloInstance(inst);
      if (!woke || !inst.hwnd || !isWindowAlive(inst.hwnd)) {
        inst.detached = false;
        this.onStatusPatch(accountId, { nativeDetached: false });
        if (acc && !this.networkBlocked) {
          await this.restartAccount(acc);
        }
        return false;
      }
    }

    inst.detached = false;
    inst.hiddenByHost = false;
    this.embedInstance(inst, true);
    this.onStatusPatch(accountId, { nativeDetached: false });
    return false;
  }

  async restartAccount(account: SocialAccount): Promise<void> {
    await this.closeAccountInstance(account.id);
    if (this.activeAccountId === account.id || account.keepAlive) {
      await this.ensureLaunched(account);
    }
  }

  async closeAccountInstance(accountId: string): Promise<void> {
    const inst = this.instances.get(accountId);
    const profileHome =
      inst?.profileHome || this.vault.getLocalNativeZaloHome(accountId);
    this.instances.delete(accountId);

    if (inst?.hwnd && isWindowAlive(inst.hwnd)) {
      requestGracefulWindowClose(inst.hwnd);
    }

    if (inst?.childProcess) {
      const exited = await waitForProcessExit(inst.childProcess, 3200);
      if (!exited) {
        await killProcessTreeWindows(inst.pid);
      }
    } else if (inst?.pid) {
      const exited = await waitForPidExit(inst.pid, 2500);
      if (!exited) {
        await killProcessTreeWindows(inst.pid);
      }
    }

    // Also close any relaunched PIDs belonging strictly to THIS account's isolated profileHome
    const marker = path.join(profileHome, 'AppData', 'Roaming', 'ZaloData').toLowerCase();
    const strayPids = findZaloMainPidsMatchingDataDir(marker);
    for (const strayPid of strayPids) {
      await killProcessTreeWindows(strayPid);
    }

    await new Promise((r) => setTimeout(r, 250));

    this.onStatusPatch(accountId, {
      mounted: false,
      loading: false,
      nativePid: undefined,
      zaloSyncConfirmStalled: false
    });
  }

  async closeExternalStandaloneZalo(): Promise<number> {
    const sysAppData = process.env.APPDATA;
    if (!sysAppData) return 0;
    const sysZaloData = path.join(sysAppData, 'ZaloData').toLowerCase();
    const managedPids = new Set<number>(
      Array.from(this.instances.values()).map((i) => i.pid)
    );
    try {
      const externalPids = findZaloMainPidsMatchingDataDir(sysZaloData);
      let closed = 0;
      for (const pid of externalPids) {
        if (!pid || managedPids.has(pid)) continue;
        await killProcessTreeWindows(pid);
        closed += 1;
      }
      if (closed > 0) {
        for (const id of this.instances.keys()) {
          this.onStatusPatch(id, { externalDuplicateZalo: false });
        }
      }
      return closed;
    } catch {
      return 0;
    }
  }

  async resetAndRelaunchAccount(account: SocialAccount): Promise<void> {
    await this.closeAccountInstance(account.id);
    // Archive existing Vault `current` into snapshots/ so a reset starts truly fresh
    // instead of immediately re-hydrating the same broken DB on launch.
    await this.vault.archiveNativeZaloCurrentForReset(account.id).catch(() => {});
    const localHome = this.vault.getLocalNativeZaloHome(account.id);
    await fs.rm(localHome, { recursive: true, force: true }).catch(() => {});
    if (this.vault.getNetworkRoot()) {
      const directHome = this.vault.getDirectNetworkZaloHome(account.id);
      await fs.rm(directHome, { recursive: true, force: true }).catch(() => {});
    }
    if (this.activeAccountId === account.id) {
      await this.ensureLaunched(account, { skipHydrate: true });
    }
  }

  /**
   * Gracefully closes all running Zalo.exe instances without tearing down the manager's
   * monitor loop (used when relocating local storage folder between drives in Settings).
   */
  async closeAllActiveInstances(): Promise<string[]> {
    this.clearSettledResyncTimers();
    const ids = Array.from(this.instances.keys());
    await Promise.all(ids.map((id) => this.closeAccountInstance(id)));
    return ids;
  }

  async closeAllForShutdown(): Promise<string[]> {
    this.clearSettledResyncTimers();
    if (this.displayMetricsListener) {
      screen.off('display-metrics-changed', this.displayMetricsListener);
      this.displayMetricsListener = null;
    }
    if (this.monitorTimer) {
      clearInterval(this.monitorTimer);
      this.monitorTimer = null;
    }
    const ids = Array.from(this.instances.keys());
    await Promise.all(ids.map((id) => this.closeAccountInstance(id)));
    return ids;
  }

  /** Where this account's Zalo keeps its data now: this PC, or the Network Drive when run from it. */
  getProfileHome(accountId: string): string {
    return (
      this.instances.get(accountId)?.profileHome ?? this.vault.getLocalNativeZaloHome(accountId)
    );
  }

  getRunningAccountIds(): string[] {
    return Array.from(this.instances.keys());
  }

  private getMainWindowHwnd(): number {
    if (this.mainWindow.isDestroyed()) return 0;
    return readNativeWindowHandle(this.mainWindow.getNativeWindowHandle());
  }

  private clearSettledResyncTimers(): void {
    for (const t of this.settledResyncTimers) {
      clearTimeout(t);
    }
    this.settledResyncTimers = [];
  }

  private scheduleSettledResync(forceRelayout = false): void {
    this.clearSettledResyncTimers();
    this.syncActiveEmbeddedPosition(false, true, forceRelayout);
    // Single quiet post-transition settle check (never triggers a second 1px relayout pulse)
    const t = setTimeout(() => {
      this.syncActiveEmbeddedPosition(false, false, false);
    }, 220);
    this.settledResyncTimers.push(t);
  }

  private syncActiveEmbeddedPosition(
    activate: boolean,
    force = false,
    forceRelayout = false
  ): void {
    if (this.networkBlocked || this.overlayVisible || !this.activeAccountId) return;
    if (
      this.mainWindow.isDestroyed() ||
      !this.mainWindow.isVisible() ||
      this.mainWindow.isMinimized()
    ) {
      return;
    }

    const inst = this.instances.get(this.activeAccountId);
    if (!inst || !inst.hwnd || inst.detached || inst.waking || !isWindowAlive(inst.hwnd)) return;

    // Never call raw Win32 ShowWindow(SW_SHOW) on a Zalo window that Zalo itself hid via `×`
    // (`BrowserWindow.hide()` -> `WebContents::WasHidden()`); let `wakeHiddenZaloInstance` wake it first!
    if (!inst.hiddenByHost && !isWindowVisible(inst.hwnd)) {
      if (Date.now() - inst.lastWakeAttemptAt > 2500) {
        void this.recoverTrayHiddenInstance(inst.accountId, inst);
      }
      return;
    }

    const parentHwnd = this.getMainWindowHwnd();
    if (!parentHwnd) return;
    if (getWindowOwner(inst.hwnd) !== parentHwnd) {
      const wasVisibleBeforeEmbed = isWindowVisible(inst.hwnd);
      embedWindowAsChild(inst.hwnd, parentHwnd);
      if (wasVisibleBeforeEmbed && !isWindowVisible(inst.hwnd)) {
        inst.hiddenByHost = true;
      }
      inst.lastRegionKey = '';
      forceRelayout = true;
    }

    const bounds = this.mainWindow.getContentBounds();
    const disp = screen.getDisplayMatching(bounds);
    const scale = disp.scaleFactor || 1;
    const ownerRect = getWindowVisibleRect(parentHwnd) || getWindowRect(parentHwnd);
    if (!ownerRect) return;

    const clientX = Math.round(this.currentStageBounds.x * scale);
    const clientY = Math.round(this.currentStageBounds.y * scale);
    const clientW = Math.round(this.currentStageBounds.width * scale);
    const clientH = Math.round(this.currentStageBounds.height * scale);

    if (clientW <= 0 || clientH <= 0) return;

    const wasMaximized = isWindowMaximized(inst.hwnd);
    const boundsKey = `${ownerRect.left},${ownerRect.top},${clientX},${clientY},${clientW},${clientH},${scale}`;
    if (
      !force &&
      !forceRelayout &&
      !wasMaximized &&
      !inst.hiddenByHost &&
      inst.lastEmbeddedBoundsKey === boundsKey &&
      !activate
    ) {
      return;
    }
    inst.lastEmbeddedBoundsKey = boundsKey;
    inst.hiddenByHost = false;
    inst.lastDriftSignature = '';

    const regionKey = `${Math.round(this.currentStageBounds.width)},${Math.round(this.currentStageBounds.height)}`;
    const needSize = force || forceRelayout || wasMaximized || inst.lastRegionKey !== regionKey;
    if (inst.lastRegionKey !== regionKey) inst.fixedSize = null;
    inst.lastRegionKey = regionKey;

    const target = placeInStage(
      { x: clientX, y: clientY, width: clientW, height: clientH },
      inst.fixedSize
    );
    positionEmbeddedChild(
      inst.hwnd,
      parentHwnd,
      target.x,
      target.y,
      target.width,
      target.height,
      scale,
      true,
      activate,
      needSize,
      forceRelayout || wasMaximized
    );
  }

  private bindMainWindowGeometryEvents(): void {
    const syncMove = (): void => {
      this.syncActiveEmbeddedPosition(false, false, false);
    };
    const syncResize = (): void => {
      this.syncActiveEmbeddedPosition(false, true, false);
    };
    const syncSettled = (): void => {
      this.scheduleSettledResync(false);
    };
    const syncSettledRelayout = (): void => {
      this.scheduleSettledResync(true);
    };
    const hideActive = (): void => {
      this.clearSettledResyncTimers();
      if (!this.activeAccountId) return;
      const inst = this.instances.get(this.activeAccountId);
      if (inst && inst.hwnd && !inst.detached) {
        this.hideManagedInstance(inst);
      }
    };

    // Track move, resize, maximize/unmaximize, fullscreen, restore, and display DPI changes
    // continuously so embedded Zalo stays pixel-locked and never leaves unpainted dead zones.
    this.mainWindow.on('move', syncMove);
    this.mainWindow.on('moved', syncMove);
    this.mainWindow.on('resize', syncResize);
    this.mainWindow.on('resized', syncSettled);
    this.mainWindow.on('maximize', syncSettledRelayout);
    this.mainWindow.on('unmaximize', syncSettledRelayout);
    this.mainWindow.on('enter-full-screen', syncSettledRelayout);
    this.mainWindow.on('leave-full-screen', syncSettledRelayout);
    this.mainWindow.on('minimize', hideActive);
    this.mainWindow.on('hide', hideActive);
    this.mainWindow.on('restore', syncSettled);
    this.mainWindow.on('show', syncSettled);

    this.displayMetricsListener = () => {
      this.scheduleSettledResync(true);
    };
    screen.on('display-metrics-changed', this.displayMetricsListener);
  }

  private readonly surfaceThemes = new Map<string, ResolvedTheme>();

  /** Tells the window frame whether this Zalo is light or dark, so the two can match. */
  private async refreshSurface(accountId: string, profileHome: string): Promise<void> {
    const theme = await readZaloTheme(profileHome);
    if (this.surfaceThemes.get(accountId) === theme) return;
    this.surfaceThemes.set(accountId, theme);
    this.onStatusPatch(accountId, {
      surfaceTheme: theme,
      surfaceColor: PLATFORM_SURFACES.zalo[theme]
    });
  }

  /**
   * Monitors every managed Native Zalo PC instance:
   * - Detects HWND replacement (e.g. Login window -> Chat window) or PID relaunch & re-embeds cleanly
   * - Reads live unread count from native window title
   * - Guards parent-child binding if Zalo tries to reset its window style
   */
  private startMonitorLoop(): void {
    this.monitorTimer = setInterval(() => {
      if (this.mainWindow.isDestroyed()) return;
      const parentHwnd = this.getMainWindowHwnd();
      this.monitorTickCount += 1;
      const checkSyncStallThisTick = this.monitorTickCount % SYNC_STALL_CHECK_EVERY_TICKS === 0;

      try {
        for (const [accountId, inst] of this.instances.entries()) {
          if (inst.adopting || inst.waking) continue;

          if (checkSyncStallThisTick) void this.refreshSurface(accountId, inst.profileHome);

          if (checkSyncStallThisTick && !inst.syncCheckInFlight) {
            const renderZlog = path.join(
              inst.profileHome,
              'AppData',
              'Roaming',
              'ZaloData',
              'cal',
              'render.zlog'
            );
            inst.syncCheckInFlight = true;
            void detectStuckZaloSyncConfirmAsync(renderZlog, inst.zlogScanCache)
              .then(({ stalled, cache }) => {
                if (this.instances.get(accountId) !== inst) return;
                inst.zlogScanCache = cache;
                if (stalled !== inst.lastSyncStalled) {
                  inst.lastSyncStalled = stalled;
                  this.onStatusPatch(accountId, { zaloSyncConfirmStalled: stalled });
                }
              })
              .catch(() => {})
              .finally(() => {
                inst.syncCheckInFlight = false;
              });
          }

          if (!inst.hwnd || !isWindowAlive(inst.hwnd)) {
            const samePidWin = findChromeWindowByPids(new Set([inst.pid]), true, parentHwnd);
            if (samePidWin) {
              inst.hwnd = samePidWin.hwnd;
              inst.lastTitle = samePidWin.title || 'Zalo';
              if (!inst.detached) {
                this.embedInstance(inst);
              }
              continue;
            }

            const acc = this.store.getAccountById(accountId);
            if (acc) {
              void this.tryAdoptRelaunchedInstance(acc, inst);
            }
            continue;
          }

          const title = getWindowTitle(inst.hwnd);
          if (title && title !== inst.lastTitle) {
            inst.lastTitle = title;
            // The title changes at login, when the window may start to accept the stage size.
            inst.fixedSize = null;
            this.onStatusPatch(accountId, {
              title,
              unreadCount: parseUnreadCountFromTitle('zalo', title)
            });
          }

          if (!inst.detached && parentHwnd) {
            const shouldBeVisible =
              !this.networkBlocked &&
              this.activeAccountId === accountId &&
              !this.overlayVisible &&
              this.mainWindow.isVisible() &&
              !this.mainWindow.isMinimized();

            // Only adopt a replacement top-level window when `inst.hwnd` is hidden/replaced
            // (e.g. Login window hidden -> Main Chat window opened). If Zalo hid itself to tray
            // via its own `×` button (`!hiddenByHost && !isWindowVisible`), officially wake it
            // via `second-instance` so WebContents::WasShown() runs instead of freezing!
            if (shouldBeVisible && !isWindowVisible(inst.hwnd)) {
              const escapedTop = findChromeWindowByPids(new Set([inst.pid]), true, 0);
              if (escapedTop && escapedTop.hwnd !== inst.hwnd && getWindowOwner(escapedTop.hwnd) === 0) {
                inst.hwnd = escapedTop.hwnd;
                inst.lastTitle = escapedTop.title || 'Zalo';
                inst.hiddenByHost = false;
                this.embedInstance(inst);
                continue;
              }
              if (!inst.hiddenByHost) {
                if (Date.now() - inst.lastWakeAttemptAt > 2500) {
                  void this.recoverTrayHiddenInstance(accountId, inst);
                }
                continue;
              }
              // Sage hid it earlier (e.g. during modal/minimize), now it should be visible again
              this.syncActiveEmbeddedPosition(false, true, false);
              continue;
            }

            const curOwner = getWindowOwner(inst.hwnd);
            if (curOwner !== parentHwnd) {
              this.embedInstance(inst);
              continue;
            }

            if (!shouldBeVisible) {
              // Ensure inactive/modal-covered Zalo never pops over another tab or Liquid Glass modal
              if (isWindowVisible(inst.hwnd)) {
                this.hideManagedInstance(inst);
              }
              continue;
            }

            // Guard against Zalo calling BrowserWindow.maximize()/setBounds() or user clicking
            // Zalo's inner maximize button: immediately restore normal state & lock flush in stage.
            if (isWindowMaximized(inst.hwnd)) {
              this.syncActiveEmbeddedPosition(false, true, true);
              continue;
            }

            const pRect = getWindowVisibleRect(parentHwnd) || getWindowRect(parentHwnd);
            const visRect = getWindowVisibleRect(inst.hwnd);
            if (pRect && visRect) {
              const disp = screen.getDisplayMatching(this.mainWindow.getContentBounds());
              const scale = disp.scaleFactor || 1;
              const actualW = visRect.right - visRect.left;
              const actualH = visRect.bottom - visRect.top;
              if (
                inst.fixedSize &&
                (Math.abs(inst.fixedSize.width - actualW) > 2 ||
                  Math.abs(inst.fixedSize.height - actualH) > 2)
              ) {
                inst.fixedSize = null;
              }
              const stage = {
                x: Math.round(this.currentStageBounds.x * scale),
                y: Math.round(this.currentStageBounds.y * scale),
                width: Math.round(this.currentStageBounds.width * scale),
                height: Math.round(this.currentStageBounds.height * scale)
              };
              const expected = placeInStage(stage, inst.fixedSize);
              const expLeft = pRect.left + expected.x;
              const expTop = pRect.top + expected.y;
              const expW = expected.width;
              const expH = expected.height;
              const drifted =
                Math.abs(visRect.left - expLeft) > 4 ||
                Math.abs(visRect.top - expTop) > 4 ||
                Math.abs(actualW - expW) > 6 ||
                Math.abs(actualH - expH) > 6;
              if (drifted) {
                const sig = `${expLeft},${expTop},${expW},${expH}|${visRect.left},${visRect.top},${actualW},${actualH}`;
                if (inst.lastDriftSignature !== sig) {
                  // Smooth non-blocking position correction ONLY (never forceRelayout 1px pulse
                  // during normal idle/scrolling!) and never loop on an uncorrectable min-size clamp.
                  this.syncActiveEmbeddedPosition(false, true, false);
                  inst.lastDriftSignature = sig;
                } else if (
                  !inst.fixedSize &&
                  actualW <= stage.width + 6 &&
                  actualH <= stage.height + 6 &&
                  (actualW < stage.width - 24 || actualH < stage.height - 24)
                ) {
                  // Asked for the stage size, unchanged a tick later: this window has its own size.
                  inst.fixedSize = { width: actualW, height: actualH };
                  this.syncActiveEmbeddedPosition(false, true, false);
                }
              } else if (inst.lastDriftSignature) {
                inst.lastDriftSignature = '';
              }
            }
          }
        }
      } catch {
        // Non-fatal tick
      }
    }, MONITOR_INTERVAL_MS);
  }

  private async waitForZaloMainWindow(
    rootPid: number,
    profileHome: string,
    timeoutMs: number
  ): Promise<number | null> {
    const start = Date.now();
    const parentHwnd = this.getMainWindowHwnd();
    let activePid = rootPid;

    while (Date.now() - start < timeoutMs) {
      const pids = new Set<number>([activePid]);
      const refreshedPid = findZaloMainPidByProfileHome(profileHome);
      if (refreshedPid) {
        activePid = refreshedPid;
        pids.add(refreshedPid);
      }

      const found = findChromeWindowByPids(pids, true, parentHwnd);
      if (found) return found.hwnd;

      await new Promise((r) => setTimeout(r, 150));
    }
    return null;
  }

  /**
   * Configures Zalo PC's received-files path (`new_zrf_path` + `dialog_last_dir.json`),
   * disk-space resource root (user's chosen C:/D: drive or optional Network Drive), and
   * clears duplicate global screenshot hotkeys so Sage-managed Zalo NEVER conflicts with
   * the standalone Zalo app on the PC.
   */
  private async configureZaloStorageAndIsolation(
    account: SocialAccount,
    roamingDir: string
  ): Promise<void> {
    try {
      const zaloDataDir = path.join(roamingDir, 'ZaloData');
      await fs.mkdir(zaloDataDir, { recursive: true });

      const appSettings = this.store.getSettings();
      const useNetworkVault = Boolean(appSettings.networkVaultEnabled && this.vault.getNetworkRoot());
      const media = useNetworkVault
        ? await this.vault.resolveMediaDownloadDir(
            'zalo',
            account.name,
            account.id,
            appSettings.saveDownloadsToNetwork
          )
        : { dir: '', isNetwork: false };

      let targetReceivedFilesDir = '';
      if (media.isNetwork && media.dir) {
        targetReceivedFilesDir = media.dir;
      } else if (appSettings.dataStoragePath) {
        const slug = slugifyAccountName(account.name, account.id);
        targetReceivedFilesDir = path.join(appSettings.dataStoragePath, 'media', 'zalo', slug);
        await fs.mkdir(targetReceivedFilesDir, { recursive: true });
      }

      if (targetReceivedFilesDir) {
        const lastDirFile = path.join(zaloDataDir, 'dialog_last_dir.json');
        await fs.writeFile(
          lastDirFile,
          JSON.stringify({ lastDir: targetReceivedFilesDir }, null, 2),
          'utf8'
        );
      }

      const configPath = path.join(zaloDataDir, 'config.json');
      let cfg: Record<string, unknown> = {};
      if (await fileExists(configPath)) {
        const raw = (await fs.readFile(configPath, 'utf8')).replace(/^\uFEFF/, '');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          cfg = parsed as Record<string, unknown>;
        }
      }

      // Clean any stale empty ChatDB override
      const dbLoc = (cfg.db_path as { location?: string } | undefined)?.location || '';
      if (dbLoc && dbLoc.endsWith('\\ChatDB')) {
        delete cfg.db_path;
      }

      // Disable duplicate global hotkeys so Sage Zalo never steals Ctrl+Alt+S/A from standalone Zalo
      cfg['shortcut-screenshot'] = '';
      cfg['shortcut-screenshot-withoutZ'] = '';

      // Pre-align Zalo's saved window bounds to Sage Social's stage so it won't jump on startup
      if (this.currentStageBounds.width >= 400 && this.currentStageBounds.height >= 400) {
        const prevSize =
          cfg.size && typeof cfg.size === 'object'
            ? (cfg.size as Record<string, unknown>)
            : {};
        cfg.size = {
          ...prevSize,
          posX: Math.max(0, this.currentStageBounds.x),
          posY: Math.max(0, this.currentStageBounds.y),
          width: this.currentStageBounds.width,
          height: this.currentStageBounds.height,
          maximize: 0
        };
      }

      // Point Zalo's disk-space checker (`WindowsDrivePathManager`) to the Network Drive when
      // Network Vault is enabled, or to the user's chosen local drive (e.g. D:\ or C:\) in local mode.
      const netRoot = useNetworkVault ? this.vault.getNetworkRoot() : '';
      const networkResourceRoot = resolveNetworkResourceRoot(netRoot);
      if (networkResourceRoot) {
        const netAccess = await this.vault.isReachable(1200);
        if (netAccess.reachable && netAccess.writable) {
          cfg.resource = {
            has_user_data: false,
            location: {
              path: networkResourceRoot,
              label: 'Network Drive'
            }
          };
        }
      } else if (appSettings.dataStoragePath) {
        const localRoot = path.parse(path.resolve(appSettings.dataStoragePath)).root;
        if (localRoot) {
          cfg.resource = {
            has_user_data: false,
            location: {
              path: localRoot,
              label: `Drive ${localRoot.replace(/\\+$/, '')}`
            }
          };
        }
      }

      if (targetReceivedFilesDir) {
        cfg.new_zrf_path = { path: targetReceivedFilesDir, version: 0 };
      }

      await fs.writeFile(configPath, JSON.stringify(cfg, null, 2), 'utf8');
    } catch {
      // Non-fatal
    }
  }

  private async checkExternalDuplicateZaloSession(managedRoamingDir: string): Promise<boolean> {
    try {
      const sysAppData = process.env.APPDATA;
      if (!sysAppData) return false;
      const extMarker = await fs.readFile(path.join(sysAppData, 'z_u.txt'), 'utf8').catch(() => '');
      const ownMarker = await fs
        .readFile(path.join(managedRoamingDir, 'z_u.txt'), 'utf8')
        .catch(() => '');
      const extUid = extMarker.trim().split('.')[0];
      const ownUid = ownMarker.trim().split('.')[0];
      if (!extUid || !ownUid || extUid !== ownUid) return false;

      const sysZaloData = path.join(sysAppData, 'ZaloData').toLowerCase();
      return findZaloMainPidsMatchingDataDir(sysZaloData).length > 0;
    } catch {
      return false;
    }
  }
}

/**
 * Pure-Win32 (~3ms, zero PowerShell) lookup of every main `Zalo.exe` PID whose
 * process tree uses `dataDirNeedle` in `--user-data-dir="..."`.
 */
function findZaloMainPidsMatchingDataDir(dataDirNeedleLower: string): number[] {
  if (process.platform !== 'win32' || !dataDirNeedleLower) return [];
  const procs = listWin32ProcessesByName('Zalo.exe');
  if (procs.length === 0) return [];

  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const mainPids = new Set<number>();

  for (const p of procs) {
    if (!p.commandLine.toLowerCase().includes(dataDirNeedleLower)) continue;
    // Walk up while parent is also a Zalo.exe process to reach the exact main browser PID
    let cur = p;
    const seen = new Set<number>([cur.pid]);
    while (byPid.has(cur.parentPid) && !seen.has(cur.parentPid)) {
      cur = byPid.get(cur.parentPid)!;
      seen.add(cur.pid);
    }
    mainPids.add(cur.pid);
  }
  return Array.from(mainPids);
}

/**
 * Finds the exact live main `Zalo.exe` PID owning a specific isolated `profileHome`
 * by matching `--user-data-dir="<profileHome>\AppData\Roaming\ZaloData"` across
 * live Win32 processes in ~3ms. Strictly isolated from standalone Zalo!
 */
function findZaloMainPidByProfileHome(profileHome: string): number | null {
  if (process.platform !== 'win32' || !profileHome) return null;
  const marker = path.join(profileHome, 'AppData', 'Roaming', 'ZaloData').toLowerCase();
  const pids = findZaloMainPidsMatchingDataDir(marker);
  return pids.length > 0 ? pids[0] : null;
}

function detectRunningZaloPath(): string | null {
  if (process.platform !== 'win32') return null;
  const procs = listWin32ProcessesByName('Zalo.exe');
  for (const p of procs) {
    if (p.imagePath && /Zalo-[0-9]/i.test(p.imagePath)) {
      return p.imagePath;
    }
  }
  return null;
}

async function listValidVersionedZaloExes(
  baseDir: string
): Promise<{ version: string; exePath: string; mtimeMs: number }[]> {
  const entries = await fs.readdir(baseDir, { withFileTypes: true }).catch(() => []);
  const results: { version: string; exePath: string; mtimeMs: number }[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || !/^Zalo-\d+/i.test(entry.name)) continue;
    const exePath = path.join(baseDir, entry.name, 'Zalo.exe');
    // Check resources.pak + icudtl.dat (NOT resources\app.asar, because Electron's patched fs
    // intercepts .asar paths as virtual archives and fails on Zalo's packaged asar!).
    const pakPath = path.join(baseDir, entry.name, 'resources.pak');
    const icuPath = path.join(baseDir, entry.name, 'icudtl.dat');
    if (!(await fileExists(exePath)) || !(await fileExists(pakPath)) || !(await fileExists(icuPath))) {
      continue;
    }
    const stat = await fs.stat(exePath).catch(() => null);
    results.push({
      version: entry.name.replace(/^Zalo-/i, ''),
      exePath,
      mtimeMs: stat?.mtimeMs || 0
    });
  }

  return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function extractVersionLabel(exePath: string): string {
  const match = exePath.match(/Zalo-([0-9.]+)/i);
  return match ? `Zalo PC ${match[1]}` : 'Zalo PC';
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function resolveNetworkResourceRoot(netRoot: string): string | null {
  const trimmed = (netRoot || '').trim();
  if (!trimmed) return null;
  if (/^[A-Za-z]:\\/.test(trimmed)) {
    return path.parse(trimmed).root;
  }
  const uncMatch = /^(\\\\[^\\]+\\[^\\]+)/.exec(trimmed);
  if (uncMatch) {
    return `${uncMatch[1]}\\`;
  }
  return null;
}

function isPidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM';
  }
}

async function waitForPidExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return !isPidAlive(pid);
}

function waitForProcessExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (child.exitCode !== null || child.killed) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);
    const onExit = (): void => {
      cleanup();
      resolve(true);
    };
    const cleanup = (): void => {
      clearTimeout(timer);
      child.off('exit', onExit);
    };
    child.once('exit', onExit);
  });
}

async function killProcessTreeWindows(pid: number): Promise<void> {
  try {
    await execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      timeout: 3000,
      windowsHide: true
    });
  } catch {
    try {
      process.kill(pid);
    } catch {
      // already exited
    }
  }
}

const ZLOG_RECORD_MAGIC = Buffer.from('OkQCpVF5');
const ZLOG_WAITING_CONFIRM_ID = 'olyA7L'; // state: confirm_timeout_handler.waiting_for_user_confirm
const ZLOG_SYNC_RESOLVED_IDS = new Set([
  'fv5OTm', // state: confirm_timeout_handler.mobile_active
  'erzq9m', // state: confirm_timeout_handler.no_timeout
  'gXv31i', // Mobile first request confirm with data
  '8We4Jw', // state: init.idle (canceled or completed)
  '1Gqhfx' // finish sync msg
]);

function parseZlogSyncTimestamps(slice: Buffer): {
  lastWaitingTs: number;
  lastResolvedTs: number;
} {
  let lastWaitingTs = 0;
  let lastResolvedTs = 0;
  let pos = 0;

  while ((pos = slice.indexOf(ZLOG_RECORD_MAGIC, pos)) !== -1) {
    if (pos >= 11) {
      const ts = Number(slice.readBigUInt64BE(pos - 11));
      if (ts > 1_600_000_000_000 && ts < 2_500_000_000_000) {
        const b1Idx = slice.indexOf('b$1', pos + 8);
        if (b1Idx !== -1 && b1Idx - pos < 48 && b1Idx + 10 <= slice.length) {
          const symId = slice.subarray(b1Idx + 4, b1Idx + 10).toString('ascii');
          if (symId === ZLOG_WAITING_CONFIRM_ID) {
            if (ts > lastWaitingTs) lastWaitingTs = ts;
          } else if (ZLOG_SYNC_RESOLVED_IDS.has(symId)) {
            if (ts > lastResolvedTs) lastResolvedTs = ts;
          }
        }
      }
    }
    pos += 8;
  }

  return { lastWaitingTs, lastResolvedTs };
}

function isSyncConfirmStalled(
  lastWaitingTs: number,
  lastResolvedTs: number,
  nowMs: number,
  thresholdMs: number
): boolean {
  if (lastWaitingTs <= 0 || lastWaitingTs <= lastResolvedTs) return false;
  const elapsed = nowMs - lastWaitingTs;
  // Zalo's own sync confirmation modal expires at 15 minutes; ignore ancient stale markers >20m
  return elapsed >= thresholdMs && elapsed <= 20 * 60 * 1000;
}

/**
 * Non-blocking async version used by `startMonitorLoop()` so scanning up to 512KB of
 * `ZaloData\cal\render.zlog` runs off the Electron main thread (and skips disk reads
 * completely via `size` + `mtimeMs` caching when the log hasn't grown).
 */
export async function detectStuckZaloSyncConfirmAsync(
  zlogPath: string,
  prevCache: ZlogScanCache | null = null,
  nowMs = Date.now(),
  thresholdMs = 25_000
): Promise<{ stalled: boolean; cache: ZlogScanCache | null }> {
  let fh: fs.FileHandle | null = null;
  try {
    const stat = await fs.stat(zlogPath);
    if (!stat.isFile() || stat.size < 32) {
      return { stalled: false, cache: null };
    }

    if (prevCache && prevCache.size === stat.size && prevCache.mtimeMs === stat.mtimeMs) {
      return {
        stalled: isSyncConfirmStalled(
          prevCache.lastWaitingTs,
          prevCache.lastResolvedTs,
          nowMs,
          thresholdMs
        ),
        cache: prevCache
      };
    }

    const maxRead = 512 * 1024;
    const readSize = Math.min(stat.size, maxRead);
    const startOffset = stat.size - readSize;
    const buf = Buffer.allocUnsafe(readSize);

    fh = await fs.open(zlogPath, 'r');
    const { bytesRead } = await fh.read(buf, 0, readSize, startOffset);
    if (bytesRead < 32) {
      return { stalled: false, cache: null };
    }

    const slice = bytesRead === readSize ? buf : buf.subarray(0, bytesRead);
    const { lastWaitingTs, lastResolvedTs } = parseZlogSyncTimestamps(slice);
    const cache: ZlogScanCache = {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      lastWaitingTs,
      lastResolvedTs
    };
    return {
      stalled: isSyncConfirmStalled(lastWaitingTs, lastResolvedTs, nowMs, thresholdMs),
      cache
    };
  } catch {
    return { stalled: false, cache: null };
  } finally {
    if (fh !== null) {
      await fh.close().catch(() => {});
    }
  }
}

/**
 * Lightweight, read-only detector (<1ms, reads tail <=512KB of ZaloData\cal\render.zlog)
 * for Zalo PC's known `cmd 603` control-socket hang, where Zalo stays stuck on
 * "Xác nhận để bắt đầu đồng bộ" for 8 minutes (`offline_timeout = 480000ms`) even after
 * the user already confirmed on mobile.
 */
export function detectStuckZaloSyncConfirm(
  zlogPath: string,
  nowMs = Date.now(),
  thresholdMs = 25_000
): boolean {
  let fd: number | null = null;
  try {
    const stat = fsSync.statSync(zlogPath);
    if (!stat.isFile() || stat.size < 32) return false;

    const maxRead = 512 * 1024;
    const readSize = Math.min(stat.size, maxRead);
    const startOffset = stat.size - readSize;
    const buf = Buffer.allocUnsafe(readSize);

    fd = fsSync.openSync(zlogPath, 'r');
    const bytesRead = fsSync.readSync(fd, buf, 0, readSize, startOffset);
    if (bytesRead < 32) return false;
    const slice = bytesRead === readSize ? buf : buf.subarray(0, bytesRead);

    const { lastWaitingTs, lastResolvedTs } = parseZlogSyncTimestamps(slice);
    return isSyncConfirmStalled(lastWaitingTs, lastResolvedTs, nowMs, thresholdMs);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fsSync.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}
