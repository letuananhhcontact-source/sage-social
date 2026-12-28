import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { nativeImage, Notification, type NativeImage } from 'electron';
import { PLATFORMS } from '@shared/platforms';
import type { PlatformId, SocialAccount } from '@shared/types';
import type { AlertPopups } from './alertPopups';
import { buildToastXml, isCallText } from './alertRules';

/** A plain "something is new" waits this long for the message itself to arrive another way. */
const PLAIN_WAIT_MS = 2_500;
const PLAIN_COVERED_MS = 6_000;
const SAME_AGAIN_MS = 4_000;
const CALL_LASTS_MS = 90_000;
const KEPT_PER_ACCOUNT = 5;
const KEPT_PREVIEWS = 30;
/** A notification without the sender's picture is better than a late one. */
const FOUND_WITHIN_MS = 2_500;
const DRAWN_WITHIN_MS = 1_200;
const NEW_MESSAGE = 'Có tin nhắn mới';
/**
 * In Do Not Disturb, Windows takes a notification off the screen as soon as it is shown. Word of
 * that comes late on a busy computer, but well before one that was really shown would go.
 */
const HELD_BACK_WITHIN_MS = 4_000;
const HELD_BACK_AT_ONCE_MS = 600;

export interface MessageAlert {
  sender?: string;
  text?: string;
  /** The sender's picture as a `data:` address, once it is there. */
  senderPicture?: Promise<string | null>;
  /** A picture of the app's own pop-up, which shows the sender and the message. */
  preview?: NativeImage;
  /** The app has made a sound already. */
  silent?: boolean;
  /** After the account came to the front. */
  onOpen?: () => void;
}

export interface CallAlert {
  caller?: string;
  onOpen?: () => void;
  /** For calls whose end nobody reports. */
  lastsMs?: number;
}

interface AccountNotifierOptions {
  /** For pictures: Windows only takes them from files. Emptied at every start. */
  tempDir: string;
  getAccount: (accountId: string) => SocialAccount | undefined;
  /** The user is looking at this account right now. */
  isInFront: (accountId: string) => boolean;
  openAccount: (accountId: string) => void;
  /** Someone's picture or initials, as a PNG `data:` address. */
  drawPicture: (
    who: Pick<SocialAccount, 'avatar' | 'accentColor' | 'name'>
  ) => Promise<string | null>;
  /** A platform's icon as a `data:` address. */
  drawMark: (platform: PlatformId) => Promise<string | null>;
  popups: AlertPopups;
  /** Whether they may show what Windows holds back. */
  mayUsePopups: () => boolean;
  isDoNotDisturb: () => boolean;
  /** Lights up the taskbar button. */
  drawAttention: () => void;
}

/** Shows Windows notifications that say, with name and picture, which account they belong to. */
export class AccountNotifier {
  private readonly options: AccountNotifierOptions;
  /** Kept, or clicking them does nothing any more. */
  private readonly shown = new Map<string, Notification[]>();
  private readonly calls = new Map<string, { toast: Notification; timer: NodeJS.Timeout }>();
  private readonly lastDetailed = new Map<string, { at: number; key: string }>();
  private readonly plainTimers = new Map<string, NodeJS.Timeout>();
  private readonly avatars = new Map<string, { source: string; file: string; data: string }>();
  private previews: string[] = [];
  private fileNumber = 0;

  constructor(options: AccountNotifierOptions) {
    this.options = options;
    fs.rmSync(options.tempDir, { recursive: true, force: true });
    fs.mkdirSync(options.tempDir, { recursive: true });
  }

  /** A new message, with whatever is known about it. */
  message(accountId: string, alert: MessageAlert = {}): void {
    const account = this.options.getAccount(accountId);
    if (!account || this.options.isInFront(accountId)) return;
    const { sender, text, preview } = alert;
    if (!sender && !text && !preview) {
      this.plain(accountId, { silent: alert.silent });
      return;
    }
    const now = Date.now();
    const key = preview ? '' : `${sender}\n${text}`;
    const last = this.lastDetailed.get(accountId);
    if (key && last?.key === key && now - last.at < SAME_AGAIN_MS) return;
    this.lastDetailed.set(accountId, { at: now, key });
    clearTimeout(this.plainTimers.get(accountId));

    const { silent, onOpen } = alert;
    if (preview) this.show(account, { lines: [NEW_MESSAGE], preview, silent, onOpen });
    else void this.showSender(account, alert);
  }

  private async showSender(
    account: SocialAccount,
    { sender, text = '', senderPicture, silent, onOpen }: MessageAlert,
    line = NEW_MESSAGE
  ): Promise<void> {
    const { platform, accentColor } = account;
    // Without a sender, the place it came from takes that part.
    const name = sender || (platform === 'web' ? account.name : PLATFORMS[platform].name);
    const found = sender ? senderPicture : this.options.drawMark(platform);
    const avatar = found && (await inTime(found, FOUND_WITHIN_MS));
    const who = { avatar: avatar ?? undefined, accentColor, name };
    const picture = await inTime(this.options.drawPicture(who), DRAWN_WITHIN_MS);
    if (this.options.isInFront(account.id)) return;
    this.show(account, {
      lines: [line],
      sender: { name, text, picture },
      silent,
      onOpen
    });
  }

  /** Something is new, but not what. Left out when the message itself is shown around this time. */
  plain(
    accountId: string,
    { line, text = 'Bấm để mở', silent }: { line?: string; text?: string; silent?: boolean } = {}
  ): void {
    clearTimeout(this.plainTimers.get(accountId));
    this.plainTimers.set(
      accountId,
      setTimeout(() => {
        this.plainTimers.delete(accountId);
        const last = this.lastDetailed.get(accountId);
        const account = this.options.getAccount(accountId);
        if (!account || this.options.isInFront(accountId)) return;
        if (last && Date.now() - last.at < PLAIN_COVERED_MS) return;
        void this.showSender(account, { text, silent }, line);
      }, PLAIN_WAIT_MS)
    );
  }

  /** Someone calls. Stays on the screen until the call ends, is opened or dismissed. */
  call(accountId: string, { caller = '', onOpen, lastsMs = CALL_LASTS_MS }: CallAlert = {}): void {
    const account = this.options.getAccount(accountId);
    if (!account || this.calls.has(accountId) || this.options.isInFront(accountId)) return;
    clearTimeout(this.plainTimers.get(accountId));
    this.lastDetailed.set(accountId, { at: Date.now(), key: 'call' });
    // The caller may already come as a sentence, like "An đang gọi cho bạn".
    const lines = isCallText(caller) ? [caller] : ['Cuộc gọi đến', caller];
    // Every app rings by itself.
    const toast = this.show(account, { lines, silent: true, call: true, onOpen });
    if (!toast) return;
    const timer = setTimeout(() => this.endCall(accountId), lastsMs);
    this.calls.set(accountId, { toast, timer });
  }

  endCall(accountId: string): void {
    const call = this.calls.get(accountId);
    if (!call) return;
    this.calls.delete(accountId);
    clearTimeout(call.timer);
    call.toast.close();
  }

  /** The user is looking at the account, so what is left of its notifications is no news. */
  clear(accountId: string): void {
    clearTimeout(this.plainTimers.get(accountId));
    const toasts = this.shown.get(accountId);
    this.shown.delete(accountId);
    this.options.popups.clear(accountId);
    this.endCall(accountId);
    for (const toast of toasts ?? []) toast.close();
  }

  /** Shows what a notification of this account looks like. */
  async sample(accountId: string): Promise<void> {
    await this.preparePicture(accountId);
    const account = this.options.getAccount(accountId);
    if (account) {
      await this.showSender(account, {
        sender: 'Người gửi',
        text: 'Đây là thông báo thử. Tin nhắn mới sẽ hiện như thế này.'
      });
    }
  }

  private show(
    account: SocialAccount,
    input: {
      lines: string[];
      sender?: { name: string; text: string; picture: string | null };
      preview?: NativeImage;
      silent?: boolean;
      call?: boolean;
      onOpen?: () => void;
    }
  ): Notification | null {
    if (!Notification.isSupported()) return null;
    const title = `${account.name} · ${PLATFORMS[account.platform].name}`;
    const toast = new Notification({
      toastXml: buildToastXml({
        title,
        lines: input.lines,
        sender: input.sender && {
          name: input.sender.name,
          text: input.sender.text,
          pictureUrl: this.pictureUrl(input.sender.picture)
        },
        avatarUrl: this.avatarUrl(account.id),
        previewUrl: input.preview && this.previewUrl(input.preview),
        silent: Boolean(input.silent) || account.muted,
        call: Boolean(input.call)
      })
    });
    const open = (): void => {
      this.options.openAccount(account.id);
      input.onOpen?.();
      this.clear(account.id);
    };
    toast.on('click', open);
    // Calls come through anyway.
    if (!input.call && this.options.mayUsePopups()) {
      const withinMs = this.options.isDoNotDisturb() ? HELD_BACK_WITHIN_MS : HELD_BACK_AT_ONCE_MS;
      const shownAt = Date.now();
      toast.once('close', () => {
        const byWindows = this.shown.get(account.id)?.includes(toast);
        if (!byWindows || Date.now() - shownAt > withinMs) return;
        this.options.popups.show({
          accountId: account.id,
          title,
          lines: input.lines,
          avatar: this.avatars.get(account.id)?.data,
          sender: input.sender && {
            name: input.sender.name,
            text: input.sender.text,
            picture: input.sender.picture ?? undefined
          },
          preview: input.preview?.toDataURL(),
          onOpen: open
        });
      });
    }
    toast.on('failed', (_event, error) => {
      console.error('[notify] Windows refused a notification:', error);
    });
    const kept = this.shown.get(account.id) ?? [];
    kept.push(toast);
    if (kept.length > KEPT_PER_ACCOUNT) kept.shift()?.close();
    this.shown.set(account.id, kept);
    toast.show();
    if (!account.muted) this.options.drawAttention();
    return toast;
  }

  private writeImage(name: string, image: NativeImage): string | undefined {
    try {
      fs.mkdirSync(this.options.tempDir, { recursive: true });
      const file = path.join(this.options.tempDir, name);
      fs.writeFileSync(file, image.toPNG());
      return file;
    } catch (err) {
      console.error('[notify] Could not write a picture', err);
      return undefined;
    }
  }

  /**
   * Gets an account's picture ready. Notifications do not wait for it: one that comes before shows
   * the app's own icon instead.
   */
  async preparePicture(accountId: string): Promise<void> {
    const account = this.options.getAccount(accountId);
    if (!account) return;
    const source = [account.avatar, account.accentColor, account.name].join('\n');
    if (this.avatars.get(accountId)?.source === source) return;
    const picture = await this.options.drawPicture(account).catch(() => null);
    const image = picture && nativeImage.createFromDataURL(picture);
    const file = image && this.writeImage(`${accountId}-${++this.fileNumber}.png`, image);
    if (file && picture) {
      this.avatars.set(accountId, { source, file, data: picture });
    }
  }

  private avatarUrl(accountId: string): string | undefined {
    const avatar = this.avatars.get(accountId);
    if (!avatar) return undefined;
    // Temporary folders get cleaned up now and then.
    if (!fs.existsSync(avatar.file)) {
      this.writeImage(path.basename(avatar.file), nativeImage.createFromDataURL(avatar.data));
    }
    return pathToFileURL(avatar.file).href;
  }

  private pictureUrl(picture: string | null): string | undefined {
    return picture ? this.previewUrl(nativeImage.createFromDataURL(picture)) : undefined;
  }

  private previewUrl(image: NativeImage): string | undefined {
    const file = this.writeImage(`preview-${++this.fileNumber}.png`, image);
    if (!file) return undefined;
    this.previews.push(file);
    if (this.previews.length > KEPT_PREVIEWS) fs.rmSync(this.previews.shift()!, { force: true });
    return pathToFileURL(file).href;
  }
}

function inTime(picture: Promise<string | null>, withinMs: number): Promise<string | null> {
  const tooLate = new Promise<null>((resolve) => setTimeout(resolve, withinMs, null));
  return Promise.race([picture, tooLate]).catch(() => null);
}
