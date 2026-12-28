import fs from 'node:fs';
import path from 'node:path';
import { nativeImage, screen, type NativeImage } from 'electron';
import type { AccountNotifier } from './accountNotifier';
import {
  hasContent,
  isCallText,
  isInFolder,
  isTelegramPopup,
  isZaloPopup,
  tidyPopup,
  toastPictureFile,
  toastPictureOwner
} from './alertRules';
import { getAppHost, type AppToast, type WindowImage } from './appHost';
import { pictureOfToast } from './senderPicture';
import { hideNativeWindow, isWindowVisible, listWin32ProcessesByName } from './win32Window';

const TICK_MS = 200;
const CALL_PROGRAMS_EVERY_MS = 3_000;
const CALL_WINDOW_GONE_MS = 1_200;
const POPUP_DRAWN_WITHIN_MS = 900;
/** Zalo stores the sender's picture right before Windows shows the notification that uses it. */
const SIGNAL_LASTS_MS = 5_000;
const OWNER_KNOWN_WITHIN_MS = 1_500;
const LOOKED_AT_RECENTLY_MS = 3_000;
/** These apps do not tell when a call ends. */
const APP_CALL_LASTS_MS = 30_000;

const ZALO_APP_ID = 'com.vng.zalo';
/** How an app signs its notifications, by the way the account is opened. */
const APP_IDS: Record<string, string> = {
  'wa-app': '5319275A.WhatsAppDesktop',
  'tg-app': 'Telegram.TelegramDesktop',
  'line-app': 'NAVER.'
};

export interface RunningZalo {
  accountId: string;
  pid: number;
  hwnd: number;
  profileHome: string;
}

export interface RunningApp {
  accountId: string;
  pid: number;
  hwnd: number;
}

interface AppAlertsOptions {
  notifier: AccountNotifier;
  runningZalos: () => RunningZalo[];
  runningTelegrams: () => RunningApp[];
  /** The accounts opened with one of the other Windows apps. */
  accountsUsing: (variantId: string) => string[];
  isInFront: (accountId: string) => boolean;
  /** Whether what we show gets to the screen. */
  canShow: () => boolean;
}

/**
 * Notices what Zalo, WhatsApp, Telegram and LINE notify about, and shows it again as coming from
 * the account it belongs to. Zalo signs all its accounts' notifications the same, so which one it
 * was is told by the process: each account has its own.
 */
export class AppAlerts {
  private readonly options: AppAlertsOptions;
  private timer: NodeJS.Timeout | null = null;
  private canReadToasts = false;
  private readonly pictureWatchers = new Map<string, fs.FSWatcher>();
  private signals: { accountId: string; at: number }[] = [];
  private readonly popups = new Set<number>();
  private waiting: { toast: AppToast; since: number }[] = [];
  private callPrograms = new Map<number, string>();
  private callProgramsAt = 0;
  private readonly callSeenAt = new Map<string, number>();
  private readonly lookedAt = new Map<string, number>();

  constructor(options: AppAlertsOptions) {
    this.options = options;
  }

  start(): void {
    const host = getAppHost();
    if (this.timer || !host?.startToastWatch) return;
    this.canReadToasts = host.startToastWatch([ZALO_APP_ID, ...Object.values(APP_IDS)]);
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (err) {
        console.error('[app-alerts]', err);
      }
    }, TICK_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const watcher of this.pictureWatchers.values()) watcher.close();
    this.pictureWatchers.clear();
  }

  private tick(): void {
    const zalos = this.options.runningZalos();
    this.watchPictures(zalos);
    this.watchWindows(zalos);
    this.watchTelegram();
    this.passOnToasts();
  }

  /** The folders are let go as soon as their Zalo ends: accounts can be moved to another place. */
  private watchPictures(zalos: RunningZalo[]): void {
    const wanted = new Map(zalos.map((zalo) => [zalo.accountId, zalo]));
    for (const [accountId, watcher] of this.pictureWatchers) {
      if (wanted.has(accountId)) continue;
      watcher.close();
      this.pictureWatchers.delete(accountId);
    }
    for (const { accountId, profileHome } of zalos) {
      if (this.pictureWatchers.has(accountId)) continue;
      const folder = path.join(profileHome, 'Temp');
      try {
        const watcher = fs.watch(
          folder,
          { recursive: true, persistent: false },
          (event, file) => {
            // Also reported when the picture is removed again.
            if (event !== 'rename' || !file || !toastPictureOwner(file)) return;
            if (fs.existsSync(path.join(folder, file))) this.addSignal(accountId);
          }
        );
        watcher.on('error', () => {
          watcher.close();
          this.pictureWatchers.delete(accountId);
        });
        this.pictureWatchers.set(accountId, watcher);
      } catch {
        // Not there yet; looked for again at the next tick.
      }
    }
  }

  private addSignal(accountId: string): void {
    if (!this.canReadToasts) {
      this.options.notifier.message(accountId, { silent: true });
      return;
    }
    this.signals.push({ accountId, at: Date.now() });
  }

  private watchWindows(zalos: RunningZalo[]): void {
    const host = getAppHost();
    if (!host || zalos.length === 0) return;
    const now = Date.now();
    const byPid = new Map(zalos.map((zalo) => [zalo.pid, zalo]));
    for (const { accountId } of zalos) {
      if (this.options.isInFront(accountId)) this.lookedAt.set(accountId, now);
    }

    if (now - this.callProgramsAt > CALL_PROGRAMS_EVERY_MS) {
      this.callProgramsAt = now;
      this.callPrograms = new Map(
        listWin32ProcessesByName('ZaloCall.exe').flatMap((call) => {
          const zalo = byPid.get(call.parentPid);
          return zalo ? [[call.pid, zalo.accountId] as const] : [];
        })
      );
    }

    const scale = screen.getPrimaryDisplay().scaleFactor || 1;
    const calling = new Set<string>();
    for (const window of host.listAppWindows([...byPid.keys(), ...this.callPrograms.keys()])) {
      if (!window.visible) {
        this.popups.delete(window.hwnd);
        continue;
      }
      const caller = this.callPrograms.get(window.pid);
      if (caller) {
        if (window.width / scale >= 160 && window.height / scale >= 100) calling.add(caller);
        continue;
      }
      const zalo = byPid.get(window.pid);
      if (zalo && !this.popups.has(window.hwnd) && isZaloPopup(window, zalo.hwnd, scale)) {
        this.popups.add(window.hwnd);
        void this.passOnPopup(zalo.accountId, window.hwnd);
      }
    }
    this.followCalls(calling, now);
  }

  private watchTelegram(): void {
    const host = getAppHost();
    const telegrams = host ? this.options.runningTelegrams() : [];
    if (!host || telegrams.length === 0) return;
    const byPid = new Map(telegrams.map((telegram) => [telegram.pid, telegram]));
    const scale = screen.getPrimaryDisplay().scaleFactor || 1;
    for (const window of host.listAppWindows([...byPid.keys()])) {
      const telegram = byPid.get(window.pid);
      if (!window.visible) this.popups.delete(window.hwnd);
      else if (
        telegram &&
        !this.popups.has(window.hwnd) &&
        isTelegramPopup(window, telegram.hwnd, scale)
      ) {
        this.popups.add(window.hwnd);
        void this.passOnPopup(telegram.accountId, window.hwnd);
      }
    }
  }

  /** Zalo opens a call in a window of its own, for calls in both directions. */
  private followCalls(calling: Set<string>, now: number): void {
    for (const accountId of calling) {
      const isNew = !this.callSeenAt.has(accountId);
      this.callSeenAt.set(accountId, now);
      // Someone who was just using this account made the call, or sees it anyway.
      const lookedAt = this.lookedAt.get(accountId) ?? 0;
      if (isNew && now - lookedAt > LOOKED_AT_RECENTLY_MS) this.options.notifier.call(accountId);
    }
    for (const [accountId, seenAt] of this.callSeenAt) {
      if (now - seenAt < CALL_WINDOW_GONE_MS) continue;
      this.callSeenAt.delete(accountId);
      this.options.notifier.endCall(accountId);
    }
  }

  /**
   * Replaces an app's own pop-up, which does not say which account it is for, by ours. While
   * ours stay off the screen, the app's own one is left alone: it shows regardless.
   */
  private async passOnPopup(accountId: string, hwnd: number): Promise<void> {
    if (this.options.isInFront(accountId)) return;
    const preview = await drawnPopup(hwnd);
    if (preview && this.options.canShow()) {
      hideNativeWindow(hwnd);
      this.popups.delete(hwnd);
    }
    // The app plays its own sound.
    this.options.notifier.message(accountId, { preview: preview ?? undefined, silent: true });
  }

  private passOnToasts(): void {
    const host = getAppHost();
    if (!host || !this.canReadToasts) return;
    const now = Date.now();
    for (const toast of host.takeToasts()) this.waiting.push({ toast, since: now });
    this.waiting = this.waiting.filter(({ toast, since }) => {
      const owner = this.ownerOf(toast);
      if (owner) this.passOnToast(owner, toast);
      // Without one it comes from a Zalo outside Sage Social, and is none of our business.
      return !owner && now - since < OWNER_KNOWN_WITHIN_MS;
    });
  }

  private ownerOf(toast: AppToast): string | null {
    if (toast.appId.startsWith(ZALO_APP_ID)) {
      const file = toastPictureFile(toast.picture, toast.appId, '');
      if (file) {
        // The picture lies in the folder of the account that was written to.
        const owner = this.options.runningZalos().find((zalo) => isInFolder(file, zalo.profileHome));
        const at = this.signals.findIndex((signal) => signal.accountId === owner?.accountId);
        if (at >= 0) this.signals.splice(at, 1);
        return owner?.accountId ?? null;
      }
      const now = Date.now();
      this.signals = this.signals.filter((signal) => now - signal.at < SIGNAL_LASTS_MS);
      return this.signals.shift()?.accountId ?? null;
    }
    const variantId = Object.keys(APP_IDS).find((id) => toast.appId.startsWith(APP_IDS[id]));
    const accounts = variantId ? this.options.accountsUsing(variantId) : [];
    // Several Telegram accounts sign alike; their unread counts tell which one it is.
    return accounts.length === 1 ? accounts[0] : null;
  }

  private passOnToast(accountId: string, toast: AppToast): void {
    const [sender = '', ...rest] = toast.lines;
    const text = rest.join('\n');
    if (this.options.isInFront(accountId)) return;
    if (isCallText(sender, text)) {
      // The app's own one stays: it has the buttons to answer with.
      this.options.notifier.call(accountId, { caller: sender, lastsMs: APP_CALL_LASTS_MS });
      return;
    }
    // The app may clear its picture away together with its notification.
    const senderPicture = pictureOfToast(toast.picture, toast.appId);
    void senderPicture.then(() => getAppHost()?.dismissToast(toast.id));
    this.options.notifier.message(accountId, { sender, text, senderPicture, silent: true });
  }
}

/** A picture of the pop-up once it is drawn and no longer changes. */
async function drawnPopup(hwnd: number): Promise<NativeImage | null> {
  const host = getAppHost();
  const deadline = Date.now() + POPUP_DRAWN_WITHIN_MS;
  let previous: WindowImage | null = null;
  while (host && Date.now() < deadline && isWindowVisible(hwnd)) {
    const current = host.captureWindow(hwnd);
    if (current && hasContent(current)) {
      if (previous?.pixels.equals(current.pixels)) break;
      previous = current;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  if (!previous) return null;
  const scale = screen.getPrimaryDisplay().scaleFactor || 1;
  const { width, height, pixels } = tidyPopup(previous, scale);
  return nativeImage.createFromBitmap(pixels, { width, height });
}
