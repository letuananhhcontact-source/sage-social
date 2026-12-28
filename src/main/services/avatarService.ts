import fs from 'node:fs/promises';
import { BrowserWindow, nativeImage, session, type Session, type WebContents } from 'electron';
import { accountKind } from '@shared/platforms';
import type { SocialAccount } from '@shared/types';
import type { AppStore } from './appStore';
import {
  betterSize,
  buildAvatarProbe,
  isPictureLink,
  pictureKey,
  sniffImageType,
  USER_ID_COOKIES
} from './avatarProbe';
import { readZaloAvatarUrl } from './zaloAvatar';

const TICK_MS = 5_000;
/** Pages draw their menus a while after loading, and signing in may not load a page at all. */
const RETRY_AFTER_MS = [5_000, 10_000, 20_000, 60_000, 300_000];
/** People do change their picture, just not often. */
const RECHECK_AFTER_MS = 30 * 60_000;

const AVATAR_WORLD_ID = 992;
const MAX_DOWNLOAD_BYTES = 3_000_000;
/** Small pictures are kept as they are; the accounts file should stay small. */
const KEEP_AS_IS_BYTES = 24_000;
const MAX_STORED_BYTES = 96_000;
const STORED_SIDE_PX = 128;

/** `avatarKey` of a picture the user picked. It is never replaced by one the app finds. */
const CHOSEN = 'manual';

/** Same storage as WhatsApp Web, without starting it. */
const WHATSAPP_QUIET_PAGE = 'https://web.whatsapp.com/favicon.ico';

interface AvatarServiceOptions {
  store: AppStore;
  /** The account's page, when it is open in the app. */
  getWebContents: (accountId: string) => WebContents | null;
  getZaloProfileHome: (accountId: string) => string;
  /** The session an account signed in with before it moved from the website to the app, if any. */
  getFormerWebSession: (account: SocialAccount) => Promise<Session | null>;
  onChanged: () => void;
}

/** Keeps each account's sidebar picture equal to the profile picture of whoever is signed in. */
export class AvatarService {
  private readonly options: AvatarServiceOptions;
  private readonly nextCheckAt = new Map<string, number>();
  private readonly misses = new Map<string, number>();
  private readonly busy = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  constructor(options: AvatarServiceOptions) {
    this.options = options;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** A page finished loading: someone may just have signed in, or changed their picture. */
  pageLoaded(accountId: string): void {
    this.misses.delete(accountId);
    this.nextCheckAt.set(accountId, Date.now() + 1_500);
  }

  /** Uses a picture from this PC. Returns false when the file is not a picture. */
  async choose(accountId: string, file: string): Promise<boolean> {
    const picture = toStoredPicture(await fs.readFile(file));
    if (!picture) return false;
    await this.options.store.setAccountAvatar(accountId, picture, CHOSEN);
    this.options.onChanged();
    return true;
  }

  async clear(accountId: string): Promise<void> {
    await this.options.store.setAccountAvatar(accountId, undefined, CHOSEN);
    this.options.onChanged();
  }

  private tick(): void {
    const now = Date.now();
    for (const account of this.options.store.getAccounts()) {
      if (this.busy.has(account.id) || now < (this.nextCheckAt.get(account.id) ?? 0)) continue;
      this.busy.add(account.id);
      void this.check(account)
        .catch(() => false)
        .then((found) => {
          this.busy.delete(account.id);
          const missed = found ? 0 : (this.misses.get(account.id) ?? 0) + 1;
          this.misses.set(account.id, missed);
          const wait = found
            ? RECHECK_AFTER_MS
            : RETRY_AFTER_MS[Math.min(missed, RETRY_AFTER_MS.length) - 1];
          // A page load during the check has already asked for an earlier one.
          const asked = this.nextCheckAt.get(account.id) ?? 0;
          this.nextCheckAt.set(account.id, asked > now ? asked : Date.now() + wait);
        });
    }
  }

  /** True when the account's current picture is known and stored. */
  private async check(account: SocialAccount): Promise<boolean> {
    const kind = accountKind(account);
    // Removed by hand counts as chosen too where nothing better can be found.
    if (account.avatarKey === CHOSEN && (account.avatar || kind === 'desktop-app')) return true;
    if (kind === 'desktop-app') return this.checkFormerWebSession(account);
    const native = kind === 'zalo-pc';
    const page = native ? null : this.options.getWebContents(account.id);
    if (!native && (!page || page.isDestroyed() || page.isLoadingMainFrame())) return false;

    const link = native
      ? await readZaloAvatarUrl(this.options.getZaloProfileHome(account.id))
      : await this.askPage(account, page!);
    if (!isPictureLink(account.platform, link)) return false;

    const key = pictureKey(account.platform, link);
    if (account.avatar && account.avatarKey === key) return true;

    const source = native ? session.fromPartition('zalo-avatars', { cache: false }) : page!.session;
    const picture = await loadPicture(betterSize(account.platform, link), source);
    if (!picture) return false;
    await this.options.store.setAccountAvatar(account.id, picture, key);
    this.options.onChanged();
    return true;
  }

  /**
   * The apps give no access to who is signed in. An account that used WhatsApp Web here before
   * still has its picture on record, which is read without opening WhatsApp Web.
   */
  private async checkFormerWebSession(account: SocialAccount): Promise<boolean> {
    if (account.avatar || account.platform !== 'whatsapp') return true;
    const former = await this.options.getFormerWebSession(account);
    if (!former) return false;
    const window = new BrowserWindow({
      show: false,
      webPreferences: { session: former, sandbox: true, contextIsolation: true }
    });
    try {
      await window.loadURL(WHATSAPP_QUIET_PAGE);
      const link = await this.askPage(account, window.webContents);
      if (!isPictureLink(account.platform, link)) return false;
      const picture = await loadPicture(link, former);
      if (!picture) return false;
      await this.options.store.setAccountAvatar(
        account.id,
        picture,
        pictureKey(account.platform, link)
      );
      this.options.onChanged();
      return true;
    } finally {
      window.destroy();
    }
  }

  private async askPage(account: SocialAccount, page: WebContents): Promise<unknown> {
    if (page.isDestroyed() || !/^https?:/.test(page.getURL())) return null;
    let userId = '';
    const cookie = USER_ID_COOKIES[account.platform];
    for (const name of cookie?.names ?? []) {
      const [match] = await page.session.cookies.get({ domain: cookie!.domain, name });
      if (match && /^\d+$/.test(match.value)) {
        userId = match.value;
        break;
      }
    }
    return page.executeJavaScriptInIsolatedWorld(AVATAR_WORLD_ID, [
      { code: buildAvatarProbe(account.platform, userId) }
    ]);
  }
}

/** Downloads a picture and returns it as a small `data:` image, or null if it is not one. */
async function loadPicture(link: string, source: Session): Promise<string | null> {
  const bytes = link.startsWith('data:') ? fromDataUrl(link) : await download(link, source);
  return bytes && toStoredPicture(bytes);
}

function toStoredPicture(bytes: Buffer): string | null {
  const type = sniffImageType(bytes);
  if (!type || bytes.length > MAX_DOWNLOAD_BYTES) return null;
  if (bytes.length <= KEEP_AS_IS_BYTES) return toDataUrl(type, bytes);

  const image = nativeImage.createFromBuffer(bytes);
  if (image.isEmpty()) {
    // WebP and AVIF, which only the window itself can draw.
    return bytes.length <= MAX_STORED_BYTES ? toDataUrl(type, bytes) : null;
  }
  const { width, height } = image.getSize();
  const side = Math.min(width, height);
  const square = image
    .crop({
      x: Math.floor((width - side) / 2),
      y: Math.floor((height - side) / 2),
      width: side,
      height: side
    })
    .resize({ width: STORED_SIDE_PX, height: STORED_SIDE_PX, quality: 'best' });
  return type === 'image/jpeg'
    ? toDataUrl(type, square.toJPEG(88))
    : toDataUrl('image/png', square.toPNG());
}

async function download(link: string, source: Session): Promise<Buffer | null> {
  const response = await source.fetch(link, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return null;
  if (Number(response.headers.get('content-length')) > MAX_DOWNLOAD_BYTES) return null;
  return Buffer.from(await response.arrayBuffer());
}

function fromDataUrl(link: string): Buffer | null {
  const [, base64, data] = /^data:image\/[\w.+-]+(;base64)?,(.*)$/s.exec(link) ?? [];
  if (data === undefined) return null;
  return base64 ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data));
}

function toDataUrl(type: string, bytes: Buffer): string {
  return `data:${type};base64,${bytes.toString('base64')}`;
}
