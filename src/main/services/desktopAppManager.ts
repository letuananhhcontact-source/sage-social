import fs from 'node:fs/promises';
import { screen, type BrowserWindow } from 'electron';
import { accountKind } from '@shared/platforms';
import type { AccountRuntimeStatus, SocialAccount, ViewportBounds } from '@shared/types';
import { parseUnreadCountFromTitle } from '@shared/unreadParser';
import type { RunningApp } from './appAlerts';
import type { AppStore } from './appStore';
import { getAppHost, type AppWindow } from './appHost';
import {
  appProcessIds,
  desktopAppByVariant,
  pickMainWindow,
  type DesktopApp
} from './desktopApps';
import {
  detachChildWindowToFloating,
  embedWindowAsChild,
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
  positionEmbeddedChild,
  readNativeWindowHandle,
  requestGracefulWindowClose
} from './win32Window';

const TICK_MS = 600;
const LOOK_EVERY_MS = 120;
/** LINE looks for updates before it opens, which alone takes over ten seconds. */
const OPEN_TIMEOUT_MS = 45_000;
/** Signing in replaces the window, so a missing one only counts as closed after a moment. */
const CLOSED_AFTER_MS = 2_000;
/** Apps that update themselves end and start again. */
const FORGOTTEN_AFTER_MS = 30_000;
const QUIT_TIMEOUT_MS = 5_000;
const QUIET_START_MS = 15_000;

interface Hosted {
  accountId: string;
  app: DesktopApp;
  home: string;
  pid: number;
  hwnd: number;
  title: string;
  /** In a window of its own, where the app decides about it. */
  detached: boolean;
  /** Hidden by us, as opposed to by the app's own close button. */
  hidden: boolean;
  placedKey: string;
  stageSize: string;
  /** Asked for the stage size and kept its own, like a sign-in window. */
  fixedSize: { width: number; height: number } | null;
  drift: string;
  busy: boolean;
  /** When its window went away, or 0 while it has one. */
  goneSince: number;
  closed: boolean;
}

interface DesktopAppManagerOptions {
  mainWindow: BrowserWindow;
  store: AppStore;
  /** Where an account's app keeps its data, for apps that can be told where. */
  getHome: (accountId: string) => string;
  onStatusPatch: (accountId: string, patch: Partial<AccountRuntimeStatus>) => void;
  /** The app put itself in front, for example after a click on its notification. */
  onWantsAttention: (accountId: string) => void;
}

/**
 * Runs WhatsApp, Telegram and LINE, as installed on this PC, inside the app's window. The apps stay
 * ordinary programs: their window is only owned by ours and kept over the stage, and it is given
 * back before ours closes.
 */
export class DesktopAppManager {
  private readonly options: DesktopAppManagerOptions;
  private readonly hosted = new Map<string, Hosted>();
  private readonly opening = new Map<string, Promise<void>>();
  /** Until when an app may not put itself in front. */
  private readonly startingQuietly = new Map<string, number>();
  private activeId: string | null = null;
  private stage: ViewportBounds = { x: 88, y: 68, width: 1100, height: 740 };
  private overlayVisible = false;
  private blocked = true;
  private timer: NodeJS.Timeout | null = null;
  private settleTimer: NodeJS.Timeout | null = null;

  constructor(options: DesktopAppManagerOptions) {
    this.options = options;
    const { mainWindow } = options;
    const follow = (): void => this.place(this.active());
    const settle = (): void => this.placeAndSettle(this.active());
    const hide = (): void => this.hide(this.active());
    for (const event of ['move', 'moved', 'resize'] as const) {
      mainWindow.on(event as 'move', follow);
    }
    for (const event of [
      'resized',
      'maximize',
      'unmaximize',
      'enter-full-screen',
      'leave-full-screen',
      'restore',
      'show'
    ] as const) {
      mainWindow.on(event as 'show', settle);
    }
    mainWindow.on('minimize', hide);
    mainWindow.on('hide', hide);
    screen.on('display-metrics-changed', settle);
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  setStageBounds(bounds: ViewportBounds): void {
    if (bounds.width <= 0 || bounds.height <= 0) return;
    this.stage = bounds;
    this.place(this.active());
  }

  setOverlayVisible(visible: boolean): void {
    this.overlayVisible = visible;
    this.showOrHideActive(!visible && this.options.mainWindow.isFocused());
  }

  setNetworkBlocked(blocked: boolean): void {
    this.blocked = blocked;
    this.showOrHideActive(false);
  }

  async activateAccount(account: SocialAccount | null): Promise<void> {
    const next = account && accountKind(account) === 'desktop-app' ? account : null;
    if (this.activeId !== next?.id) this.hide(this.active());
    this.activeId = next?.id ?? null;
    if (!next || this.blocked) return;

    await this.ensureOpen(next);
    const entry = this.hosted.get(next.id);
    if (!entry || this.activeId !== next.id) return;
    if (entry.detached) focusNativeWindow(entry.hwnd);
    else this.placeAndSettle(entry, true);
  }

  /** Opens the app without showing it, so that it can notify. */
  async openInBackground(account: SocialAccount): Promise<void> {
    if (this.blocked || accountKind(account) !== 'desktop-app') return;
    if (this.hosted.has(account.id) || this.activeId === account.id) return;
    // Its window comes to the front once more while it starts, which is not the user's wish.
    this.startingQuietly.set(account.id, Date.now() + QUIET_START_MS);
    await this.ensureOpen(account);
  }

  /** The accounts opened with one of the apps, and their windows. */
  getRunning(variantId: string): RunningApp[] {
    return [...this.hosted.values()].flatMap(({ accountId, app, pid, hwnd }) =>
      app.variantId === variantId && pid ? [{ accountId, pid, hwnd }] : []
    );
  }

  /** The user is working in this account's window. */
  isInFront(accountId: string): boolean {
    const hwnd = this.hosted.get(accountId)?.hwnd;
    return Boolean(hwnd && getAppHost()?.isForegroundWindow(hwnd));
  }

  /** Opens the app again, or for the first time if it could not be opened before. */
  async restartAccount(account: SocialAccount): Promise<void> {
    await this.closeAccount(account.id);
    if (this.activeId === account.id) await this.activateAccount(account);
  }

  async toggleDetached(accountId: string): Promise<boolean> {
    const account = this.options.store.getAccountById(accountId);
    const entry = this.hosted.get(accountId);
    if (!entry || !isWindowAlive(entry.hwnd)) {
      this.options.onStatusPatch(accountId, { nativeDetached: false });
      if (account) await this.activateAccount(account);
      return false;
    }
    entry.detached = !entry.detached;
    entry.fixedSize = null;
    this.options.onStatusPatch(accountId, { nativeDetached: entry.detached });
    if (entry.detached) {
      entry.hidden = false;
      detachChildWindowToFloating(entry.hwnd);
    } else if (isWindowVisible(entry.hwnd)) {
      this.embed(entry);
    } else {
      await this.reopen(entry);
    }
    return entry.detached;
  }

  /** Gives the window back and closes it. WhatsApp and LINE go on in the notification area. */
  async closeAccount(accountId: string): Promise<void> {
    const entry = this.hosted.get(accountId);
    this.hosted.delete(accountId);
    if (entry) {
      if (isWindowAlive(entry.hwnd)) {
        getAppHost()?.releaseAppWindow(entry.hwnd);
        requestGracefulWindowClose(entry.hwnd);
      }
      await this.quit(entry.app, entry.home);
    }
    this.options.onStatusPatch(accountId, {
      mounted: false,
      loading: false,
      nativeDetached: false,
      nativeError: undefined,
      nativeMissing: false,
      unreadCount: 0
    });
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.hosted.keys()].map((id) => this.closeAccount(id)));
  }

  async closeAllForShutdown(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.blocked = true;
    await this.closeAll();
  }

  private active(): Hosted | undefined {
    return this.activeId ? this.hosted.get(this.activeId) : undefined;
  }

  private canShow(entry: Hosted): boolean {
    const { mainWindow } = this.options;
    return (
      this.activeId === entry.accountId &&
      !this.blocked &&
      !this.overlayVisible &&
      !mainWindow.isDestroyed() &&
      mainWindow.isVisible() &&
      !mainWindow.isMinimized()
    );
  }

  private showOrHideActive(activate: boolean): void {
    const entry = this.active();
    if (!entry || entry.detached) return;
    if (this.canShow(entry)) this.placeAndSettle(entry, activate);
    else this.hide(entry);
  }

  private hide(entry: Hosted | undefined): void {
    if (!entry || entry.detached || !isWindowAlive(entry.hwnd)) return;
    entry.hidden = true;
    hideNativeWindow(entry.hwnd);
  }

  private ownHandle(): number {
    const { mainWindow } = this.options;
    if (mainWindow.isDestroyed()) return 0;
    return readNativeWindowHandle(mainWindow.getNativeWindowHandle());
  }

  private findWindow(app: DesktopApp, home: string): AppWindow | null {
    const pids = appProcessIds(app, home);
    if (pids.length === 0) return null;
    const own = this.ownHandle();
    const windows = (getAppHost()?.listAppWindows(pids) ?? []).filter((window) => {
      // Dialogs and call windows belong to the app's main window, not to nobody or to us.
      const owner = getWindowOwner(window.hwnd);
      return owner === 0 || owner === own;
    });
    return pickMainWindow(windows, app.windowClass);
  }

  private async waitForWindow(
    app: DesktopApp,
    home: string,
    stillWanted: () => boolean
  ): Promise<AppWindow | null> {
    const deadline = Date.now() + OPEN_TIMEOUT_MS;
    while (Date.now() < deadline && stillWanted()) {
      const window = this.findWindow(app, home);
      if (window) return window;
      await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
    }
    return null;
  }

  private ensureOpen(account: SocialAccount): Promise<void> {
    const entry = this.hosted.get(account.id);
    if (entry && isWindowAlive(entry.hwnd)) {
      return entry.hidden || isWindowVisible(entry.hwnd) ? Promise.resolve() : this.reopen(entry);
    }
    let task = this.opening.get(account.id);
    if (!task) {
      task = this.open(account)
        .catch((err: unknown) => this.fail(account.id, err instanceof Error ? err.message : String(err)))
        .finally(() => this.opening.delete(account.id));
      this.opening.set(account.id, task);
    }
    return task;
  }

  private fail(accountId: string, nativeError: string, nativeMissing = false): void {
    this.options.onStatusPatch(accountId, {
      isNativeApp: true,
      loading: false,
      mounted: false,
      nativeError,
      nativeMissing
    });
  }

  private async open(account: SocialAccount): Promise<void> {
    const { variantId } = account;
    const app = desktopAppByVariant(variantId);
    if (!app) return;
    this.options.onStatusPatch(account.id, {
      isNativeApp: true,
      loading: true,
      mounted: false,
      nativeError: undefined,
      nativeMissing: false
    });
    if (!getAppHost()) {
      this.fail(account.id, `Bản Sage này thiếu phần để mở ứng dụng ${app.name}. Hãy cài lại Sage.`);
      return;
    }
    const target = await app.locate();
    if (!target) {
      this.fail(account.id, `Máy này chưa cài ${app.name}.`, true);
      return;
    }

    const home = this.options.getHome(account.id);
    await fs.mkdir(home, { recursive: true });
    let window = this.findWindow(app, home);
    if (!window) {
      app.open(target, home);
      const exists = (): boolean =>
        this.options.store.getAccountById(account.id)?.variantId === variantId;
      window = await this.waitForWindow(app, home, exists);
      if (!exists()) return;
    }
    if (!window) {
      this.fail(account.id, `${app.name} chưa mở được cửa sổ. Hãy thử lại.`);
      return;
    }

    const entry: Hosted = {
      accountId: account.id,
      app,
      home,
      pid: 0,
      hwnd: 0,
      title: '',
      detached: false,
      hidden: false,
      placedKey: '',
      stageSize: '',
      fixedSize: null,
      drift: '',
      busy: false,
      goneSince: 0,
      closed: false
    };
    this.hosted.set(account.id, entry);
    this.adopt(entry, window);
  }

  /** Uses this window from now on: the first one, or the one that replaced it after signing in. */
  private adopt(entry: Hosted, window: AppWindow): void {
    entry.pid = window.pid;
    entry.hwnd = window.hwnd;
    entry.hidden = false;
    this.markPresent(entry);
    this.readTitle(entry);
    if (!entry.detached) this.embed(entry);
  }

  private markPresent(entry: Hosted): void {
    entry.goneSince = 0;
    entry.closed = false;
    this.options.onStatusPatch(entry.accountId, {
      mounted: true,
      loading: false,
      nativeDetached: entry.detached
    });
  }

  private markClosed(entry: Hosted): void {
    entry.goneSince ||= Date.now();
    entry.closed = true;
    entry.detached = false;
    this.options.onStatusPatch(entry.accountId, {
      mounted: false,
      loading: false,
      nativeDetached: false,
      unreadCount: 0
    });
  }

  private embed(entry: Hosted): void {
    const own = this.ownHandle();
    if (!own || !isWindowAlive(entry.hwnd)) return;
    // Leaves the window hidden: its taskbar button goes away only across a hide.
    embedWindowAsChild(entry.hwnd, own);
    entry.hidden = true;
    entry.placedKey = '';
    entry.fixedSize = null;
    entry.drift = '';
    if (this.canShow(entry)) this.placeAndSettle(entry, true);
    else this.hide(entry);
  }

  private stagePixels(): { x: number; y: number; width: number; height: number; scale: number } {
    const bounds = this.options.mainWindow.getContentBounds();
    const scale = screen.getDisplayMatching(bounds).scaleFactor || 1;
    return {
      x: Math.round(this.stage.x * scale),
      y: Math.round(this.stage.y * scale),
      width: Math.round(this.stage.width * scale),
      height: Math.round(this.stage.height * scale),
      scale
    };
  }

  private place(entry: Hosted | undefined, activate = false, redraw = false): void {
    if (!entry || entry.detached || entry.busy || !this.canShow(entry)) return;
    // Closed with its own button: only the app itself can bring it back properly.
    if (!isWindowAlive(entry.hwnd) || (!entry.hidden && !isWindowVisible(entry.hwnd))) return;
    const own = this.ownHandle();
    const ownRect = getWindowVisibleRect(own) || getWindowRect(own);
    if (!own || !ownRect) return;

    const { scale, ...stage } = this.stagePixels();
    const stageSize = `${stage.width}x${stage.height}`;
    if (entry.stageSize !== stageSize) entry.fixedSize = null;
    const key = `${ownRect.left},${ownRect.top},${stage.x},${stage.y},${stageSize},${scale}`;
    if (key === entry.placedKey && !entry.hidden && !activate && !redraw) return;
    entry.placedKey = key;
    entry.stageSize = stageSize;
    entry.hidden = false;
    entry.drift = '';

    const target = placeInStage(stage, entry.fixedSize);
    positionEmbeddedChild(
      entry.hwnd,
      own,
      target.x,
      target.y,
      target.width,
      target.height,
      scale,
      true,
      activate,
      true,
      redraw || isWindowMaximized(entry.hwnd)
    );
  }

  /**
   * Places the window, then asks it to lay itself out once more. Telegram and LINE ignore a new
   * size they get while hidden, and would show the old layout in a corner of the stage.
   */
  private placeAndSettle(entry: Hosted | undefined, activate = false): void {
    if (!entry) return;
    const wasHidden = entry.hidden;
    this.place(entry, activate);
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => this.place(entry, false, wasHidden), 150);
  }

  /** The window was closed or hidden by the app itself, and is needed again. */
  private async reopen(entry: Hosted): Promise<void> {
    if (entry.busy) return;
    entry.busy = true;
    this.options.onStatusPatch(entry.accountId, { mounted: false, loading: true });
    const current = (): boolean => this.hosted.get(entry.accountId) === entry;
    let window: AppWindow | null = null;
    try {
      const target = await entry.app.locate();
      if (target) {
        entry.app.open(target, entry.home);
        window = await this.waitForWindow(entry.app, entry.home, current);
      }
    } finally {
      entry.busy = false;
    }
    if (!current()) return;
    if (window) this.adopt(entry, window);
    else this.markClosed(entry);
  }

  private async quit(app: DesktopApp, home: string): Promise<void> {
    if (!app.quit) return;
    const target = await app.locate();
    if (target && appProcessIds(app, home).length > 0) app.quit(target, home);
    const deadline = Date.now() + QUIT_TIMEOUT_MS;
    let left = appProcessIds(app, home);
    while (left.length > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      left = appProcessIds(app, home);
    }
    // Started for this account only, and its folder may be about to move or go away.
    for (const pid of left) {
      try {
        process.kill(pid);
      } catch {
        // Ended meanwhile.
      }
    }
  }

  private readTitle(entry: Hosted): void {
    const title = getWindowTitle(entry.hwnd);
    if (!title || title === entry.title) return;
    entry.title = title;
    // Signing in changes the title, and often what size the window accepts.
    entry.fixedSize = null;
    this.options.onStatusPatch(entry.accountId, {
      title,
      unreadCount: parseUnreadCountFromTitle(entry.app.platform, title)
    });
  }

  private tick(): void {
    if (this.options.mainWindow.isDestroyed()) return;
    for (const entry of this.hosted.values()) {
      if (entry.busy) continue;
      try {
        this.check(entry);
      } catch (err) {
        console.error('[desktop-app]', entry.app.name, err);
      }
    }
  }

  private check(entry: Hosted): void {
    const alive = isWindowAlive(entry.hwnd);
    const visible = alive && isWindowVisible(entry.hwnd);

    if (!alive || (!visible && !entry.hidden)) {
      // Closed, sent to the notification area, or replaced by another window.
      const replacement = this.findWindow(entry.app, entry.home);
      if (replacement && replacement.hwnd !== entry.hwnd) {
        this.adopt(entry, replacement);
        return;
      }
      if (!entry.goneSince) {
        entry.goneSince = Date.now();
        this.options.onStatusPatch(entry.accountId, { mounted: false, loading: true });
      }
      const goneFor = Date.now() - entry.goneSince;
      if (!entry.closed && goneFor > CLOSED_AFTER_MS) this.markClosed(entry);
      // While the app lives on in the notification area, its window may still come back.
      if (
        goneFor > FORGOTTEN_AFTER_MS &&
        !alive &&
        appProcessIds(entry.app, entry.home).length === 0
      ) {
        this.hosted.delete(entry.accountId);
      }
      return;
    }

    const cameBack = entry.goneSince > 0;
    if (cameBack) this.markPresent(entry);
    this.readTitle(entry);
    if (entry.detached) return;

    if (
      visible &&
      (entry.hidden || cameBack) &&
      !this.canShow(entry) &&
      getAppHost()?.isForegroundWindow(entry.hwnd)
    ) {
      entry.hidden = false;
      const quiet = Date.now() < (this.startingQuietly.get(entry.accountId) ?? 0);
      if (!this.blocked && !this.overlayVisible && !quiet) {
        this.options.onWantsAttention(entry.accountId);
        return;
      }
    }
    if (!this.canShow(entry)) {
      if (visible) this.hide(entry);
      return;
    }
    if (entry.hidden) {
      this.placeAndSettle(entry);
      return;
    }
    if (getWindowOwner(entry.hwnd) !== this.ownHandle()) {
      this.embed(entry);
      return;
    }
    if (isWindowMaximized(entry.hwnd)) {
      this.place(entry, false, true);
      return;
    }
    this.correctDrift(entry);
  }

  /** Puts the window back after someone dragged it, unless it insists on a size of its own. */
  private correctDrift(entry: Hosted): void {
    const own = this.ownHandle();
    const ownRect = getWindowVisibleRect(own) || getWindowRect(own);
    const rect = getWindowVisibleRect(entry.hwnd);
    if (!ownRect || !rect) return;
    const { scale: _scale, ...stage } = this.stagePixels();
    const size = { width: rect.right - rect.left, height: rect.bottom - rect.top };
    const differs = (a: number, b: number, by: number): boolean => Math.abs(a - b) > by;
    if (
      entry.fixedSize &&
      (differs(entry.fixedSize.width, size.width, 2) ||
        differs(entry.fixedSize.height, size.height, 2))
    ) {
      entry.fixedSize = null;
    }
    const expected = placeInStage(stage, entry.fixedSize);
    if (
      !differs(rect.left, ownRect.left + expected.x, 4) &&
      !differs(rect.top, ownRect.top + expected.y, 4) &&
      !differs(size.width, expected.width, 6) &&
      !differs(size.height, expected.height, 6)
    ) {
      entry.drift = '';
      return;
    }

    const drift = JSON.stringify([ownRect, stage, rect]);
    if (entry.drift !== drift) {
      entry.placedKey = '';
      this.place(entry);
      entry.drift = drift;
    } else if (
      !entry.fixedSize &&
      size.width <= stage.width + 6 &&
      size.height <= stage.height + 6 &&
      (size.width < stage.width - 24 || size.height < stage.height - 24)
    ) {
      // Unchanged a tick after asking: this window has its own size, so it is centred.
      entry.fixedSize = size;
      entry.placedKey = '';
      this.place(entry);
    }
  }
}
