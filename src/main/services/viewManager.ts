import path from 'node:path';
import {
  BrowserWindow,
  Menu,
  WebContentsView,
  clipboard,
  nativeTheme,
  shell,
  type ContextMenuParams,
  type MenuItemConstructorOptions
} from 'electron';
import {
  accountKind,
  browserSignInOf,
  isGoogleSignIn,
  isSyncedAccount,
  resolveAccountStartUrl
} from '@shared/platforms';
import { describeSurface, PLATFORM_SURFACES } from '@shared/surfaces';
import type {
  AccountRuntimeStatus,
  AppShortcutAction,
  FindResultInfo,
  SocialAccount,
  VaultSyncState,
  ViewportBounds
} from '@shared/types';
import { parseUnreadCountFromTitle } from '@shared/unreadParser';
import { AppStore } from './appStore';
import { NetworkVaultService } from './networkVault';
import { SessionManager } from './sessionManager';
import {
  isCallPopupUrl,
  isSafeExternalUrl,
  resolvePopupNavigation
} from './zaloGuard';

const VIEWPORT_BORDER_RADIUS = 14;

/** Runs apart from the page's own scripts and only reads computed styles. */
const SURFACE_PROBE_WORLD_ID = 991;
const SURFACE_PROBE = `(() => {
  const solid = (el) => {
    for (let node = el; node; node = node.parentElement) {
      const color = getComputedStyle(node).backgroundColor;
      const alpha = /^rgba\\(.*,\\s*([\\d.]+)\\)$/.exec(color);
      if (color && color !== 'transparent' && (!alpha || Number(alpha[1]) >= 0.9)) return color;
    }
    return '';
  };
  const at = (x, y) => solid(document.elementFromPoint(x, y));
  const page = solid(document.body) || solid(document.documentElement);
  return [at(innerWidth * 0.62, 6) || page, page || at(innerWidth / 2, innerHeight / 2)];
})()`;

export class ViewManager {
  private readonly mainWindow: BrowserWindow;
  private readonly store: AppStore;
  private readonly sessionManager: SessionManager;
  private readonly vault: NetworkVaultService;
  private readonly accountPreloadPath: string;

  private readonly views = new Map<string, WebContentsView>();
  private readonly mountingPromises = new Map<string, Promise<WebContentsView>>();
  private readonly popupWindows = new Map<string, Set<BrowserWindow>>();
  private readonly callPopupWindows = new WeakSet<BrowserWindow>();
  private readonly lastCrashAt = new Map<string, number>();
  private readonly statuses = new Map<string, AccountRuntimeStatus>();

  private activeAccountId: string | null = null;
  private htmlFullScreenAccountId: string | null = null;
  private currentBounds: ViewportBounds = { x: 88, y: 68, width: 1100, height: 740 };
  private overlayHidden = false;
  private networkBlocked = true;
  private onStatusChanged: (status: AccountRuntimeStatus) => void;
  private onFindResult: (result: FindResultInfo) => void;
  private onPageLoaded?: (accountId: string) => void;
  private onPageOpened?: (accountId: string) => void;
  private onTitle?: (accountId: string, title: string, unread: number) => void;
  private onShortcut?: (action: AppShortcutAction) => void;
  private onGoogleSignIn?: (accountId: string) => void;

  constructor(options: {
    mainWindow: BrowserWindow;
    store: AppStore;
    sessionManager: SessionManager;
    vault: NetworkVaultService;
    accountPreloadPath: string;
    onStatusChanged: (status: AccountRuntimeStatus) => void;
    onFindResult: (result: FindResultInfo) => void;
    onPageLoaded?: (accountId: string) => void;
    /** The page starts from the beginning: first opened, reloaded or moved to another address. */
    onPageOpened?: (accountId: string) => void;
    onTitle?: (accountId: string, title: string, unread: number) => void;
    onShortcut?: (action: AppShortcutAction) => void;
    onGoogleSignIn?: (accountId: string) => void;
  }) {
    this.mainWindow = options.mainWindow;
    this.store = options.store;
    this.sessionManager = options.sessionManager;
    this.vault = options.vault;
    this.accountPreloadPath = options.accountPreloadPath;
    this.onStatusChanged = options.onStatusChanged;
    this.onFindResult = options.onFindResult;
    this.onPageLoaded = options.onPageLoaded;
    this.onPageOpened = options.onPageOpened;
    this.onTitle = options.onTitle;
    this.onShortcut = options.onShortcut;
    this.onGoogleSignIn = options.onGoogleSignIn;

    // Keep active WebContentsView (both normal and HTML5 fullscreen) cleanly aligned across
    // resize, maximize/unmaximize, fullscreen, and restore transitions on all platforms.
    const syncActiveViewLayout = (): void => {
      if (this.overlayHidden || this.networkBlocked || !this.activeAccountId) return;
      if (this.mainWindow.isDestroyed()) return;
      const view = this.views.get(this.activeAccountId);
      if (!view || view.webContents.isDestroyed()) return;

      if (this.htmlFullScreenAccountId === this.activeAccountId) {
        const [width, height] = this.mainWindow.getContentSize();
        view.setBorderRadius(0);
        view.setBounds({ x: 0, y: 0, width, height });
      } else {
        view.setBorderRadius(VIEWPORT_BORDER_RADIUS);
        view.setBounds(this.currentBounds);
      }
    };

    const syncActiveViewSettled = (): void => {
      syncActiveViewLayout();
      setTimeout(syncActiveViewLayout, 120);
    };

    this.mainWindow.on('resize', syncActiveViewLayout);
    this.mainWindow.on('maximize', syncActiveViewSettled);
    this.mainWindow.on('unmaximize', syncActiveViewSettled);
    this.mainWindow.on('enter-full-screen', syncActiveViewSettled);
    this.mainWindow.on('leave-full-screen', syncActiveViewSettled);
    this.mainWindow.on('restore', syncActiveViewSettled);
    this.mainWindow.on('show', syncActiveViewSettled);
  }

  private exitActiveHtmlFullScreen(): void {
    const fsId = this.htmlFullScreenAccountId;
    if (!fsId) return;
    this.htmlFullScreenAccountId = null;
    const view = this.views.get(fsId);
    if (view && !view.webContents.isDestroyed()) {
      view.setBorderRadius(VIEWPORT_BORDER_RADIUS);
      view.webContents
        .executeJavaScript('if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); }')
        .catch(() => {});
    }
    if (!this.mainWindow.isDestroyed() && this.mainWindow.isFullScreen()) {
      this.mainWindow.setFullScreen(false);
    }
  }

  getAllStatuses(): Record<string, AccountRuntimeStatus> {
    const result: Record<string, AccountRuntimeStatus> = {};
    for (const acc of this.store.getAccounts()) {
      result[acc.id] = this.getOrInitStatus(acc);
    }
    return result;
  }

  getOrInitStatus(account: SocialAccount): AccountRuntimeStatus {
    const existing = this.statuses.get(account.id);
    if (existing) return existing;

    const initial: AccountRuntimeStatus = {
      accountId: account.id,
      mounted: this.views.has(account.id),
      loading: false,
      url: resolveAccountStartUrl(account.platform, account.variantId, account.customUrl),
      title: account.name,
      unreadCount: 0,
      canGoBack: false,
      canGoForward: false,
      syncState:
        this.store.getSettings().networkVaultEnabled &&
        this.vault.getNetworkRoot() &&
        isSyncedAccount(account)
          ? 'synced'
          : 'unconfigured',
      lastSyncedAt: account.lastSyncedAt,
      chatDbBytes: 0,
      mediaBytes: 0,
      isNativeApp: accountKind(account) !== 'web'
    };
    this.statuses.set(account.id, initial);
    return initial;
  }

  updateSyncStatus(
    accountId: string,
    patch: Partial<AccountRuntimeStatus>
  ): void {
    const acc = this.store.getAccountById(accountId);
    if (!acc) return;
    const status = this.getOrInitStatus(acc);
    Object.assign(status, patch);
    this.onStatusChanged({ ...status });
  }

  setViewportBounds(bounds: ViewportBounds): void {
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const next: ViewportBounds = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height)
    };
    if (
      this.currentBounds.x === next.x &&
      this.currentBounds.y === next.y &&
      this.currentBounds.width === next.width &&
      this.currentBounds.height === next.height
    ) {
      return;
    }
    this.currentBounds = next;

    if (!this.overlayHidden && !this.networkBlocked && this.activeAccountId) {
      if (this.htmlFullScreenAccountId === this.activeAccountId) return;
      const view = this.views.get(this.activeAccountId);
      if (view) {
        view.setBounds(this.currentBounds);
      }
    }
  }

  setNetworkBlocked(blocked: boolean): void {
    this.networkBlocked = blocked;
    if (blocked) {
      this.exitActiveHtmlFullScreen();
      for (const view of this.views.values()) {
        if (!view.webContents.isDestroyed()) {
          this.detachViewFromWindow(view);
        }
      }
      return;
    }

    if (!this.overlayHidden && this.activeAccountId) {
      const activeView = this.views.get(this.activeAccountId);
      if (activeView && !activeView.webContents.isDestroyed()) {
        this.attachViewToWindow(activeView);
      }
    }
  }

  /**
   * Captures a high-speed visual snapshot of the active WebContentsView so Liquid Glass
   * modals can float over a genuinely frosted, refracted live preview while hiding
   * the native OS view layer cleanly without disconnecting Zalo/Telegram.
   */
  async setOverlayVisible(visible: boolean): Promise<string | null> {
    this.overlayHidden = visible;
    if (visible) {
      this.exitActiveHtmlFullScreen();
      let backdropDataUrl: string | null = null;
      const targetAccountId = this.activeAccountId;
      if (targetAccountId) {
        const activeView = this.views.get(targetAccountId);
        if (activeView && !activeView.webContents.isDestroyed()) {
          try {
            const img = await activeView.webContents.capturePage();
            backdropDataUrl = `data:image/jpeg;base64,${img.toJPEG(72).toString('base64')}`;
          } catch {
            backdropDataUrl = null;
          }
          // Re-check overlayHidden after async capturePage() so a rapid modal close
          // never gets clobbered by a stale detach!
          if (!this.overlayHidden) {
            return null;
          }
          if (!activeView.webContents.isDestroyed()) {
            this.detachViewFromWindow(activeView);
          }
        }
      }
      return backdropDataUrl;
    }

    // Re-attach and focus the active view instantaneously when the modal closes
    if (!this.networkBlocked && this.activeAccountId) {
      const activeView = this.views.get(this.activeAccountId);
      if (activeView && !activeView.webContents.isDestroyed()) {
        this.attachViewToWindow(activeView);
        activeView.webContents.focus();
      }
    }
    return null;
  }

  async activateAccount(accountId: string | null): Promise<void> {
    if (this.activeAccountId && this.activeAccountId !== accountId) {
      const prevId = this.activeAccountId;
      const prev = this.views.get(prevId);
      if (prev && !prev.webContents.isDestroyed()) {
        if (this.htmlFullScreenAccountId === prevId) {
          this.htmlFullScreenAccountId = null;
          prev.setBorderRadius(VIEWPORT_BORDER_RADIUS);
          prev.webContents
            .executeJavaScript('if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); }')
            .catch(() => {});
        }
        this.detachViewFromWindow(prev);
      }
    }

    this.activeAccountId = accountId;

    if (!accountId || this.networkBlocked) return;
    const account = this.store.getAccountById(accountId);
    if (!account) return;

    // Real Windows apps have a window of their own and are placed by their managers.
    if (accountKind(account) !== 'web') return;

    // A failed mount is shown in the stage through `mountError`; it must not stop the caller.
    const view = await this.ensureViewMounted(account).catch(() => null);
    if (!view) return;
    if (!this.overlayHidden && !this.networkBlocked && this.activeAccountId === accountId) {
      this.attachViewToWindow(view);
      view.webContents.focus();
      void this.sampleSurface(account.id, view);
    }
  }

  /** The page background shows while a view loads, so it follows the app's light/dark setting. */
  private stageColor(account: SocialAccount): string {
    const theme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
    return PLATFORM_SURFACES[account.platform][theme];
  }

  /** Pages repaint by themselves on `prefers-color-scheme`; their colours are read again after. */
  applyTheme(): void {
    for (const [accountId, status] of this.statuses) {
      // A page that follows the app is about to change; the frame should not wait for the reading.
      if (this.views.has(accountId) && status.surfaceTheme && !this.ownTheme.has(accountId)) {
        this.updateSyncStatus(accountId, { surfaceTheme: undefined, surfaceColor: undefined });
      }
    }
    for (const [accountId, view] of this.views) {
      if (view.webContents.isDestroyed()) continue;
      const account = this.store.getAccountById(accountId);
      if (!account) continue;
      view.setBackgroundColor(this.stageColor(account));
      // Read twice: some pages fade between the two looks.
      for (const delay of [400, 1_500]) {
        setTimeout(() => void this.sampleSurface(accountId, view), delay);
      }
    }
  }

  /** Accounts whose page keeps its own light or dark look whatever the app is set to. */
  private readonly ownTheme = new Set<string>();

  private async sampleSurface(accountId: string, view: WebContentsView): Promise<void> {
    const status = this.statuses.get(accountId);
    if (!status || view.webContents.isDestroyed()) return;
    if (!/^https?:/.test(view.webContents.getURL())) return;
    try {
      const [top, page] = (await view.webContents.executeJavaScriptInIsolatedWorld(
        SURFACE_PROBE_WORLD_ID,
        [{ code: SURFACE_PROBE }]
      )) as [string, string];
      const next = describeSurface(top, page);
      const appTheme = nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
      if (next.surfaceTheme && next.surfaceTheme !== appTheme) this.ownTheme.add(accountId);
      else if (next.surfaceTheme !== status.surfaceTheme) this.ownTheme.delete(accountId);
      if (
        next.surfaceTheme &&
        (next.surfaceColor !== status.surfaceColor || next.surfaceTheme !== status.surfaceTheme)
      ) {
        this.updateSyncStatus(accountId, next);
      }
    } catch {
      // The page navigated away meanwhile; it is sampled again when it settles.
    }
  }

  /**
   * Mounts a persistent isolated WebContentsView for an account (or returns existing),
   * deduplicating concurrent calls so startup pre-warming + tab clicks never leak ghost views.
   * Keeps Zalo & messaging views alive in the background with backgroundThrottling: false!
   */
  async ensureViewMounted(account: SocialAccount): Promise<WebContentsView> {
    const existing = this.views.get(account.id);
    if (existing && !existing.webContents.isDestroyed()) {
      return existing;
    }

    const inflight = this.mountingPromises.get(account.id);
    if (inflight) {
      return inflight;
    }

    const task = this.mountViewInternal(account)
      .catch((err: unknown) => {
        const status = this.getOrInitStatus(account);
        status.loading = false;
        status.mounted = false;
        status.mountError = err instanceof Error ? err.message : String(err);
        this.onStatusChanged({ ...status });
        throw err;
      })
      .finally(() => {
        this.mountingPromises.delete(account.id);
      });
    this.mountingPromises.set(account.id, task);
    return task;
  }

  private async mountViewInternal(account: SocialAccount): Promise<WebContentsView> {
    const status = this.getOrInitStatus(account);
    status.loading = true;
    status.mountError = undefined;
    this.onStatusChanged({ ...status });

    const { session: ses, hydrateResult } = await this.sessionManager.ensureSession(account);

    if (hydrateResult.conflict) {
      status.hasConflict = true;
      status.conflictOwner = hydrateResult.conflict.machineName;
      status.syncState = 'conflict';
    } else if (hydrateResult.hydrated) {
      await this.store.updateAccountSyncMeta(
        account.id,
        hydrateResult.revision,
        account.lastSyncedAt || new Date().toISOString()
      );
      status.syncState = 'synced';
    }

    const latestAcc = this.store.getAccountById(account.id) || account;

    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: this.accountPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: true,
        // CRITICAL: Never throttle Zalo / Telegram / Messenger WebSockets in background!
        backgroundThrottling: !latestAcc.keepAlive,
        autoplayPolicy: 'no-user-gesture-required'
      }
    });

    view.setBorderRadius(VIEWPORT_BORDER_RADIUS);
    view.setBackgroundColor(this.stageColor(latestAcc));
    view.webContents.setUserAgent(latestAcc.fingerprint.userAgent);
    view.webContents.setAudioMuted(latestAcc.muted);

    this.views.set(account.id, view);
    status.mounted = true;
    this.onStatusChanged({ ...status });

    const wc = view.webContents;

    wc.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) this.onPageOpened?.(account.id);
    });

    wc.on('did-start-loading', () => {
      status.loading = true;
      this.onStatusChanged({ ...status });
    });

    wc.on('did-stop-loading', () => {
      const curAcc = this.store.getAccountById(account.id) || account;
      status.loading = false;
      status.url = wc.getURL();
      status.canGoBack = wc.navigationHistory.canGoBack();
      status.canGoForward = wc.navigationHistory.canGoForward();
      wc.setZoomFactor(curAcc.zoomFactor || 1);
      this.onStatusChanged({ ...status });
      void this.sampleSurface(account.id, view);
      // Single-page apps draw their header a moment after the load event.
      setTimeout(() => void this.sampleSurface(account.id, view), 2_500);
      this.onPageLoaded?.(account.id);
    });

    wc.on('did-navigate', (_e, url) => {
      status.url = url;
      status.canGoBack = wc.navigationHistory.canGoBack();
      status.canGoForward = wc.navigationHistory.canGoForward();
      this.onStatusChanged({ ...status });
    });

    wc.on('did-navigate-in-page', (_e, url) => {
      status.url = url;
      status.canGoBack = wc.navigationHistory.canGoBack();
      status.canGoForward = wc.navigationHistory.canGoForward();
      this.onStatusChanged({ ...status });
    });

    wc.on('page-title-updated', (_e, title) => {
      const curAcc = this.store.getAccountById(account.id) || account;
      status.title = title || curAcc.name;
      status.unreadCount = parseUnreadCountFromTitle(curAcc.platform, title);
      this.onStatusChanged({ ...status });
      this.onTitle?.(account.id, title, status.unreadCount);
    });

    // Prevent beforeunload dialogs from blocking reloads or clean tab teardown
    wc.on('will-prevent-unload', (event) => {
      event.preventDefault();
    });

    // Recover cleanly if a heavy media/Reels/Telegram renderer crashes or gets OOM-killed
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return;
      if (this.views.get(account.id) === view) {
        this.detachViewFromWindow(view);
        this.views.delete(account.id);
      }
      if (this.htmlFullScreenAccountId === account.id) {
        this.htmlFullScreenAccountId = null;
      }
      status.mounted = false;
      status.loading = false;
      this.onStatusChanged({ ...status });

      if (!wc.isDestroyed()) {
        try {
          wc.close({ waitForBeforeUnload: false });
        } catch {
          // ignore
        }
      }

      if (this.activeAccountId === account.id && !this.networkBlocked) {
        const now = Date.now();
        const prevCrash = this.lastCrashAt.get(account.id) ?? 0;
        this.lastCrashAt.set(account.id, now);
        if (now - prevCrash > 10_000) {
          void this.activateAccount(account.id).catch(() => {});
        }
      }
    });

    // Render an inline Liquid Glass retry screen instead of leaving a dead dark blank stage
    wc.on('did-fail-load', (_e, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame || errorCode === -3) return;
      if (!validatedURL || validatedURL.startsWith('data:')) return;
      const curAcc = this.store.getAccountById(account.id) || account;
      status.loading = false;
      this.onStatusChanged({ ...status });

      const retryTarget = isSafeExternalUrl(validatedURL)
        ? validatedURL
        : resolveAccountStartUrl(curAcc.platform, curAcc.variantId, curAcc.customUrl);
      const htmlUrl = buildLoadErrorDataUrl(curAcc.name, retryTarget, errorDescription, errorCode);
      wc.loadURL(htmlUrl).catch(() => {});
    });

    // Forward global Sage Social keyboard shortcuts even when focus is inside a WebContentsView
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const shortcut = matchAppShortcut(input);
      if (!shortcut) return;
      event.preventDefault();
      this.onShortcut?.(shortcut);
    });

    // Support native HTML5 fullscreen videos (Facebook Watch/Reels/Stories, Instagram, Telegram, LinkedIn)
    // without clipping video controls behind the sidebar or top bar.
    wc.on('enter-html-full-screen', () => {
      if (this.mainWindow.isDestroyed()) return;
      this.htmlFullScreenAccountId = account.id;
      if (!this.overlayHidden && !this.networkBlocked && this.activeAccountId === account.id) {
        const [width, height] = this.mainWindow.getContentSize();
        view.setBorderRadius(0);
        view.setBounds({ x: 0, y: 0, width, height });
      }
    });

    wc.on('leave-html-full-screen', () => {
      if (this.htmlFullScreenAccountId === account.id) {
        this.htmlFullScreenAccountId = null;
      }
      const restoreNormalBounds = (): void => {
        if (view.webContents.isDestroyed()) return;
        view.setBorderRadius(VIEWPORT_BORDER_RADIUS);
        if (!this.overlayHidden && !this.networkBlocked && this.activeAccountId === account.id) {
          view.setBounds(this.currentBounds);
        }
      };
      restoreNormalBounds();
      setTimeout(restoreNormalBounds, 140);
    });

    wc.on('found-in-page', (_e, result) => {
      if (this.activeAccountId === account.id) {
        this.onFindResult({
          activeMatchOrdinal: result.activeMatchOrdinal,
          matches: result.matches
        });
      }
    });

    wc.on('context-menu', (_e, params) => {
      const curAcc = this.store.getAccountById(account.id) || account;
      this.showContextMenu(curAcc, view, params);
    });

    // Smart popup router: keeps OAuth, 2FA, Zalo/Messenger calls, and media/share dialogs
    // inside a session-bound child BrowserWindow with full audio/WebRTC/autoplay support,
    // while unwrapping Meta link-shims and opening external links in the system browser.
    this.bindPopupWindowOpenHandler(wc, latestAcc, ses);
    this.watchGoogleSignIn(wc, account.id);

    // Warm start the target platform URL
    const startUrl = resolveAccountStartUrl(
      latestAcc.platform,
      latestAcc.variantId,
      latestAcc.customUrl
    );
    wc.loadURL(startUrl, { userAgent: latestAcc.fingerprint.userAgent }).catch(() => {});

    // Measure storage size asynchronously
    this.refreshAccountStorageMetrics(latestAcc).catch(() => {});

    return view;
  }

  /**
   * Pre-mounts all keepAlive accounts (especially Zalo & Telegram) at startup
   * so sessions stay alive and real-time notifications arrive immediately.
   */
  async warmKeepAliveAccounts(): Promise<void> {
    const accounts = this.store.getAccounts();
    for (const acc of accounts) {
      if (accountKind(acc) !== 'web') continue;
      if (acc.keepAlive && !this.views.has(acc.id)) {
        await this.ensureViewMounted(acc).catch(() => {});
      }
    }
  }

  async refreshAccountStorageMetrics(account: SocialAccount): Promise<void> {
    const settings = this.store.getSettings();
    const preferDirect = settings.networkVaultEnabled && settings.directNetworkZalo === true;
    const metrics = await this.vault.getAccountStorageMetrics(account, preferDirect);
    this.updateSyncStatus(account.id, {
      chatDbBytes: metrics.chatDbBytes,
      mediaBytes: metrics.mediaBytes
    });
  }

  reloadActive(ignoreCache = false): void {
    const view = this.getActiveView();
    if (!view) {
      if (this.activeAccountId) void this.activateAccount(this.activeAccountId);
      return;
    }
    if (ignoreCache) {
      view.webContents.reloadIgnoringCache();
    } else {
      view.webContents.reload();
    }
  }

  goBackActive(): void {
    const view = this.getActiveView();
    if (view && view.webContents.navigationHistory.canGoBack()) {
      view.webContents.navigationHistory.goBack();
    }
  }

  goForwardActive(): void {
    const view = this.getActiveView();
    if (view && view.webContents.navigationHistory.canGoForward()) {
      view.webContents.navigationHistory.goForward();
    }
  }

  async setZoomActive(deltaOrReset: number | 'reset'): Promise<number> {
    if (!this.activeAccountId) return 1;
    const view = this.views.get(this.activeAccountId);
    const acc = this.store.getAccountById(this.activeAccountId);
    if (!view || !acc) return 1;

    const current = view.webContents.getZoomFactor();
    const next =
      deltaOrReset === 'reset'
        ? 1
        : Math.max(0.5, Math.min(2.0, Number((current + deltaOrReset).toFixed(2))));
    view.webContents.setZoomFactor(next);
    await this.store.updateAccountZoom(acc.id, next);
    return next;
  }

  setAccountMuted(accountId: string, muted: boolean): void {
    const view = this.views.get(accountId);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.setAudioMuted(muted);
    }
    const popups = this.popupWindows.get(accountId);
    if (popups) {
      for (const popup of popups) {
        if (!popup.isDestroyed() && !this.callPopupWindows.has(popup)) {
          popup.webContents.setAudioMuted(muted);
        }
      }
    }
  }

  setAccountKeepAlive(accountId: string, keepAlive: boolean): void {
    const view = this.views.get(accountId);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.setBackgroundThrottling(!keepAlive);
    }
  }

  findInActive(text: string, forward = true, findNext = false): void {
    const view = this.getActiveView();
    if (!view) return;
    if (!text) {
      view.webContents.stopFindInPage('clearSelection');
      this.onFindResult({ activeMatchOrdinal: 0, matches: 0 });
      return;
    }
    // Electron's `findNext` means the opposite of its name: true starts a new search.
    view.webContents.findInPage(text, { forward, findNext: !findNext });
  }

  stopFindInActive(): void {
    const view = this.getActiveView();
    if (!view) return;
    view.webContents.stopFindInPage('clearSelection');
    this.onFindResult({ activeMatchOrdinal: 0, matches: 0 });
  }

  openDevToolsForActive(): void {
    const view = this.getActiveView();
    if (!view) return;
    view.webContents.openDevTools({ mode: 'detach' });
  }

  async navigateAccountToVariant(account: SocialAccount): Promise<void> {
    const view = this.views.get(account.id);
    if (!view || view.webContents.isDestroyed()) return;
    const url = resolveAccountStartUrl(account.platform, account.variantId, account.customUrl);
    await view.webContents.loadURL(url, { userAgent: account.fingerprint.userAgent }).catch(() => {});
  }

  /** Opens the account's page again after it was signed in from outside. */
  async reopenSignedIn(account: SocialAccount, stored: Record<string, string>): Promise<void> {
    await this.navigateAccountToVariant(account);
    const wc = this.getWebContents(account.id);
    if (!wc || Object.keys(stored).length === 0) return;
    await wc.executeJavaScript(
      `for (const [key, value] of Object.entries(${JSON.stringify(stored)})) localStorage.setItem(key, value)`
    );
    await this.navigateAccountToVariant(account);
  }

  async destroyAccountView(accountId: string): Promise<void> {
    // Close any child popups first
    const popups = this.popupWindows.get(accountId);
    if (popups) {
      for (const win of popups) {
        if (!win.isDestroyed()) win.destroy();
      }
      this.popupWindows.delete(accountId);
    }

    const view = this.views.get(accountId);
    if (view) {
      this.detachViewFromWindow(view);
      await this.sessionManager.flushSession(accountId);
      if (!view.webContents.isDestroyed()) {
        view.webContents.close({ waitForBeforeUnload: false });
      }
      this.views.delete(accountId);
    }

    if (this.activeAccountId === accountId) {
      this.activeAccountId = null;
    }
    if (this.htmlFullScreenAccountId === accountId) {
      this.htmlFullScreenAccountId = null;
    }

    const status = this.statuses.get(accountId);
    if (status) {
      status.mounted = false;
      this.onStatusChanged({ ...status });
    }
  }

  /**
   * Cleanly flushes and destroys ALL views so Chromium releases LevelDB/SQLite
   * locks before the final atomic shutdown sync to the Network Drive.
   */
  async destroyAllViewsForShutdown(): Promise<string[]> {
    const mountedIds = Array.from(this.views.keys());
    for (const id of mountedIds) {
      await this.destroyAccountView(id);
    }
    // Give Chromium 250ms to finish releasing file descriptors cleanly on Windows
    if (mountedIds.length > 0) {
      await new Promise((r) => setTimeout(r, 250));
    }
    return mountedIds;
  }

  setAllSyncState(state: VaultSyncState): void {
    for (const acc of this.store.getAccounts()) {
      if (!isSyncedAccount(acc)) continue;
      this.updateSyncStatus(acc.id, { syncState: state });
    }
  }

  getMountedAccountIds(): string[] {
    return Array.from(this.views.keys());
  }

  getWebContents(accountId: string): Electron.WebContents | null {
    const view = this.views.get(accountId);
    return view && !view.webContents.isDestroyed() ? view.webContents : null;
  }

  /** The account a page, or a window it opened, belongs to. */
  accountOf(page: Electron.WebContents): string | null {
    for (const [accountId, view] of this.views) {
      if (view.webContents === page) return accountId;
    }
    for (const [accountId, popups] of this.popupWindows) {
      for (const popup of popups) {
        if (!popup.isDestroyed() && popup.webContents === page) return accountId;
      }
    }
    return null;
  }

  private getActiveView(): WebContentsView | null {
    if (!this.activeAccountId) return null;
    const view = this.views.get(this.activeAccountId);
    if (!view || view.webContents.isDestroyed()) return null;
    return view;
  }

  private attachViewToWindow(view: WebContentsView): void {
    if (this.mainWindow.isDestroyed()) return;
    const children = this.mainWindow.contentView.children;
    if (!children.includes(view)) {
      this.mainWindow.contentView.addChildView(view);
    }
    const isFullscreenView =
      Boolean(this.htmlFullScreenAccountId) &&
      this.views.get(this.htmlFullScreenAccountId!) === view;
    if (isFullscreenView) {
      const [width, height] = this.mainWindow.getContentSize();
      view.setBorderRadius(0);
      view.setBounds({ x: 0, y: 0, width, height });
    } else {
      view.setBounds(this.currentBounds);
      view.setBorderRadius(VIEWPORT_BORDER_RADIUS);
    }
  }

  private detachViewFromWindow(view: WebContentsView): void {
    if (this.mainWindow.isDestroyed()) return;
    const children = this.mainWindow.contentView.children;
    if (children.includes(view)) {
      this.mainWindow.contentView.removeChildView(view);
    }
  }

  private bindPopupWindowOpenHandler(
    wc: Electron.WebContents,
    account: SocialAccount,
    ses: Electron.Session
  ): void {
    wc.setWindowOpenHandler(({ url, frameName, features }) => {
      const latestAccount = this.store.getAccountById(account.id) || account;
      const openExternal = this.store.getSettings().openExternalLinksInBrowser;
      const openerHost = safeGetHostname(wc.getURL());
      if (this.sendToRealBrowser(account.id, url)) return { action: 'deny' };
      const { decision, resolvedUrl } = resolvePopupNavigation(
        latestAccount.platform,
        url,
        openExternal,
        latestAccount.customUrl
      );

      if (decision === 'deny') {
        return { action: 'deny' };
      }

      if (decision === 'external') {
        if (isSafeExternalUrl(resolvedUrl)) {
          shell.openExternal(resolvedUrl).catch(() => {});
        }
        return { action: 'deny' };
      }

      const isCallPopup = isCallPopupUrl(resolvedUrl);

      return {
        action: 'allow',
        createWindow: (options) => {
          const reqWidth =
            typeof options.width === 'number' && options.width >= 420 ? options.width : 1020;
          const reqHeight =
            typeof options.height === 'number' && options.height >= 480 ? options.height : 740;
          const popup = new BrowserWindow({
            ...options,
            width: reqWidth,
            height: reqHeight,
            minWidth: 420,
            minHeight: 480,
            autoHideMenuBar: true,
            title: `${latestAccount.name} — ${isCallPopup ? 'Cuộc gọi' : frameName || 'Cửa sổ phụ'}`,
            webPreferences: {
              ...options.webPreferences,
              session: ses,
              preload: this.accountPreloadPath,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              spellcheck: true,
              backgroundThrottling: false,
              autoplayPolicy: 'no-user-gesture-required'
            }
          });
          if (isCallPopup) {
            this.callPopupWindows.add(popup);
          }

          const pwc = popup.webContents;
          pwc.setUserAgent(latestAccount.fingerprint.userAgent);
          pwc.setAudioMuted(isCallPopup ? false : latestAccount.muted);

          // Prevent beforeunload dialogs from blocking closing call/share popups
          pwc.on('will-prevent-unload', (event) => {
            event.preventDefault();
          });

          pwc.on('render-process-gone', () => {
            if (!popup.isDestroyed()) {
              popup.destroy();
            }
          });

          // Handle about:blank popups that subsequently navigate to a call or external link
          const handleCallPromotion = (navUrl: string): void => {
            if (!isCallPopupUrl(navUrl)) return;
            const curAcc = this.store.getAccountById(account.id) || latestAccount;
            this.callPopupWindows.add(popup);
            pwc.setAudioMuted(false);
            if (!popup.isDestroyed()) {
              popup.setTitle(`${curAcc.name} — Cuộc gọi`);
            }
          };

          pwc.on('did-navigate', (_e, navUrl) => handleCallPromotion(navUrl));
          pwc.on('did-navigate-in-page', (_e, navUrl) => handleCallPromotion(navUrl));

          pwc.on('will-navigate', (event, navUrl) => {
            const curAcc = this.store.getAccountById(account.id) || latestAccount;
            const allowExternal = this.store.getSettings().openExternalLinksInBrowser;
            const navRes = resolvePopupNavigation(
              curAcc.platform,
              navUrl,
              allowExternal,
              curAcc.customUrl
            );
            if (navRes.decision === 'deny') {
              event.preventDefault();
              return;
            }
            if (navRes.decision === 'external') {
              // Allow same-host navigations relative to the opener page (e.g. local/same-origin call pages)
              // while still routing external sites & unwrapped link-shims to the system browser.
              const navHost = safeGetHostname(navRes.resolvedUrl);
              if (openerHost && navHost && navHost === openerHost) {
                return;
              }
              event.preventDefault();
              if (isSafeExternalUrl(navRes.resolvedUrl)) {
                shell.openExternal(navRes.resolvedUrl).catch(() => {});
              }
              const curUrl = pwc.getURL();
              if (!curUrl || curUrl === 'about:blank' || curUrl.startsWith('about:blank#')) {
                if (!popup.isDestroyed()) popup.close();
              }
            }
          });

          pwc.on('context-menu', (_e, params) => {
            const curAcc = this.store.getAccountById(account.id) || latestAccount;
            this.showPopupContextMenu(popup, curAcc, params);
          });

          this.bindPopupWindowOpenHandler(pwc, latestAccount, ses);
          this.watchGoogleSignIn(pwc, account.id, popup);
          this.trackPopupWindow(account.id, popup);
          void features;
          return pwc;
        }
      };
    });
  }

  /** Google turns down every app that embeds a browser, so its sign-in goes to Chrome or Edge. */
  private sendToRealBrowser(accountId: string, url: string): boolean {
    const account = this.store.getAccountById(accountId);
    if (!this.onGoogleSignIn || !account || !browserSignInOf(account) || !isGoogleSignIn(url)) {
      return false;
    }
    this.onGoogleSignIn(accountId);
    return true;
  }

  private watchGoogleSignIn(wc: Electron.WebContents, accountId: string, popup?: BrowserWindow): void {
    // An account may simply start on a Google page, which must not open a browser every time.
    let byPerson = Boolean(popup);
    const leave = (): void => {
      if (popup) setImmediate(() => !popup.isDestroyed() && popup.destroy());
    };
    wc.on('will-navigate', (event) => {
      byPerson = true;
      if (!this.sendToRealBrowser(accountId, event.url)) return;
      event.preventDefault();
      leave();
    });
    wc.on('will-redirect', (event) => {
      if (!event.isMainFrame || !byPerson) return;
      if (!this.sendToRealBrowser(accountId, event.url)) return;
      event.preventDefault();
      leave();
    });
    wc.on('did-navigate', (_event, url) => {
      byPerson = Boolean(popup);
      if (url.includes('/rejected')) this.sendToRealBrowser(accountId, url);
    });
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame && url.includes('/rejected')) this.sendToRealBrowser(accountId, url);
    });
  }

  private trackPopupWindow(accountId: string, popup: BrowserWindow): void {
    let set = this.popupWindows.get(accountId);
    if (!set) {
      set = new Set();
      this.popupWindows.set(accountId, set);
    }
    set.add(popup);
    popup.on('closed', () => {
      set?.delete(popup);
    });
  }

  private buildBaseContextMenu(
    wc: Electron.WebContents,
    account: SocialAccount,
    params: ContextMenuParams
  ): MenuItemConstructorOptions[] {
    const template: MenuItemConstructorOptions[] = [];

    // Spellcheck suggestions when right-clicking a misspelled word
    if (params.misspelledWord) {
      if (params.dictionarySuggestions.length > 0) {
        for (const suggestion of params.dictionarySuggestions.slice(0, 6)) {
          template.push({
            label: suggestion,
            click: () => wc.replaceMisspelling(suggestion)
          });
        }
      } else {
        template.push({ label: 'Không có gợi ý chính tả', enabled: false });
      }
      template.push({
        label: `Thêm "${params.misspelledWord}" vào từ điển`,
        click: () => wc.session.addWordToSpellCheckerDictionary(params.misspelledWord)
      });
      template.push({ type: 'separator' });
    }

    if (params.selectionText) {
      template.push({ label: 'Sao chép', role: 'copy' });
    }
    if (params.isEditable) {
      template.push(
        { label: 'Cắt', role: 'cut' },
        { label: 'Dán', role: 'paste' },
        { label: 'Chọn tất cả', role: 'selectAll' }
      );
    }
    if (params.linkURL) {
      if (template.length > 0) template.push({ type: 'separator' });
      if (isSafeExternalUrl(params.linkURL)) {
        template.push({
          label: 'Mở liên kết bằng trình duyệt ngoài',
          click: () => shell.openExternal(params.linkURL).catch(() => {})
        });
      }
      template.push({
        label: 'Sao chép đường dẫn',
        click: () => clipboard.writeText(params.linkURL)
      });
    }
    if (params.mediaType === 'image' && params.srcURL) {
      if (template.length > 0) template.push({ type: 'separator' });
      template.push(
        {
          label: 'Sao chép hình ảnh',
          click: () => wc.copyImageAt(params.x, params.y)
        },
        {
          label: 'Lưu hình ảnh vào ổ đĩa Network',
          click: () => wc.downloadURL(params.srcURL)
        }
      );
    }
    // Only show copy/download for direct HTTP(S) videos (MSE/DASH blob: URLs cannot be downloaded directly)
    if (params.mediaType === 'video' && params.srcURL && /^https?:/i.test(params.srcURL)) {
      if (template.length > 0) template.push({ type: 'separator' });
      template.push(
        {
          label: 'Sao chép liên kết video',
          click: () => clipboard.writeText(params.srcURL)
        },
        {
          label: 'Lưu video vào ổ đĩa Network',
          click: () => wc.downloadURL(params.srcURL)
        }
      );
    }

    if (template.length > 0) {
      template.push({ type: 'separator' });
    }
    template.push(
      {
        label: 'Quay lại',
        enabled: wc.navigationHistory.canGoBack(),
        click: () => wc.navigationHistory.goBack()
      },
      {
        label: 'Tiến tới',
        enabled: wc.navigationHistory.canGoForward(),
        click: () => wc.navigationHistory.goForward()
      },
      {
        label: 'Tải lại trang',
        click: () => wc.reload()
      },
      { type: 'separator' },
      {
        label: `Kiểm tra phần tử (${account.name})`,
        click: () => wc.inspectElement(params.x, params.y)
      }
    );

    return template;
  }

  private showContextMenu(
    account: SocialAccount,
    view: WebContentsView,
    params: ContextMenuParams
  ): void {
    const template = this.buildBaseContextMenu(view.webContents, account, params);
    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: this.mainWindow });
  }

  private showPopupContextMenu(
    popup: BrowserWindow,
    account: SocialAccount,
    params: ContextMenuParams
  ): void {
    if (popup.isDestroyed()) return;
    const wc = popup.webContents;
    const template = this.buildBaseContextMenu(wc, account, params);
    const currentUrl = wc.getURL();
    if (isSafeExternalUrl(currentUrl)) {
      template.splice(template.length - 2, 0, {
        label: 'Mở trang này bằng trình duyệt ngoài',
        click: () => shell.openExternal(currentUrl).catch(() => {})
      });
    }
    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: popup });
  }
}

function safeGetHostname(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function matchAppShortcut(input: Electron.Input): AppShortcutAction | null {
  if (!input.control || input.alt || input.meta) return null;

  if (!input.shift && input.key >= '1' && input.key <= '9') {
    return { type: 'switch-platform', index: Number(input.key) - 1 };
  }
  if (input.key === 'Tab') {
    return { type: 'cycle-account', reverse: input.shift };
  }

  const lower = input.key.toLowerCase();
  if (!input.shift && lower === 'n') {
    return { type: 'new-account' };
  }
  if (!input.shift && lower === 'f') {
    return { type: 'toggle-find' };
  }
  if (lower === 'r') {
    return { type: 'reload', ignoreCache: input.shift };
  }
  if (!input.shift && input.key === ',') {
    return { type: 'open-settings' };
  }
  if (input.key === '=' || input.key === '+') {
    return { type: 'zoom', deltaOrReset: 0.1 };
  }
  if (!input.shift && input.key === '-') {
    return { type: 'zoom', deltaOrReset: -0.1 };
  }
  if (!input.shift && input.key === '0') {
    return { type: 'zoom', deltaOrReset: 'reset' };
  }
  return null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildLoadErrorDataUrl(
  accountName: string,
  retryUrl: string,
  errorDescription: string,
  errorCode: number
): string {
  const safeName = escapeHtml(accountName);
  const safeUrl = escapeHtml(retryUrl);
  const safeErr = escapeHtml(`${errorDescription || 'CONNECTION_FAILED'} (${errorCode})`);
  const jsUrl = JSON.stringify(retryUrl).replace(/</g, '\\u003c');

  const html = `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<title>Không thể tải trang — ${safeName}</title>
<style>
  :root{color-scheme:light dark;--bg:#f5f5f7;--text:#1d1d1f;--text2:#5b5b60;--code:#e9e9ed;--blue:#0071ec}
  @media (prefers-color-scheme:dark){
    :root{--bg:#1c1c1e;--text:#f5f5f7;--text2:#aeaeb2;--code:#2c2c2e;--blue:#0974df}
  }
  *{box-sizing:border-box;margin:0;padding:0}
  body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
    font-family:'Segoe UI Variable Text','Segoe UI',sans-serif;color:var(--text);background:var(--bg)}
  .card{max-width:440px;width:100%;text-align:center}
  h1{font-size:17px;font-weight:600;margin-bottom:8px}
  p{font-size:13px;color:var(--text2);line-height:1.55;margin-bottom:16px}
  code{display:block;font-size:11.5px;color:var(--text2);background:var(--code);
    padding:8px 10px;border-radius:8px;margin-bottom:18px;word-break:break-all}
  button{min-height:30px;padding:0 16px;border-radius:15px;border:0;background:var(--blue);color:#fff;
    font:600 13px 'Segoe UI Variable Text','Segoe UI',sans-serif;cursor:pointer}
  button:hover{filter:brightness(1.08)}
</style>
</head>
<body>
  <div class="card">
    <h1>Không thể kết nối trang (${safeName})</h1>
    <p>Kiểm tra lại kết nối mạng hoặc cấu hình proxy của tài khoản này rồi thử tải lại.</p>
    <code>${safeErr} — ${safeUrl}</code>
    <button type="button" onclick="window.location.href=${jsUrl}">Tải lại trang</button>
  </div>
</body>
</html>`;

  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

export function resolveAccountPreloadPath(preloadDir: string): string {
  return path.join(preloadDir, 'accountPreload.js');
}
