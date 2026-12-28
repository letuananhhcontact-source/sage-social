/** What counts as something new, and how a notification is worded. No Electron in here. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppWindow, WindowImage } from './appHost';

const CALL =
  /cuộc gọi (?:thoại|video|nhóm|đến)|(?:đang|đã) gọi (?:cho )?(?:bạn|đến)|gọi (?:thoại|video) đến|incoming .{0,16}call|is calling|started a .{0,12}call|(?:voice|video) call from/i;
const CALL_IS_OVER =
  /nhỡ|đã kết thúc|không trả lời|bị từ chối|missed|ended|declined|no answer|unanswered/i;

/** Whether a notification is about a call that rings now, and not one that was missed. */
export function isCallText(...texts: (string | undefined)[]): boolean {
  const text = texts.filter(Boolean).join('\n');
  return CALL.test(text) && !CALL_IS_OVER.test(text);
}

const NEWS_IN_TITLE =
  /messaged you|sent (?:you )?an? |replied to you|mentioned you|nhắn tin cho bạn|đã nhắn tin|đã gửi (?:cho bạn|một|tin)|đã trả lời bạn|đã nhắc đến bạn/i;

/** Sites like Facebook blink "… messaged you" in the tab title. Returns that text, or ''. */
export function newsFromTitle(title: string): string {
  const text = title.replace(/^\(\d+\+?\)\s*/, '').trim();
  return NEWS_IN_TITLE.test(text) || isCallText(text) ? text : '';
}

const SENDER_IN_NEWS =
  /^(.{1,80}?)\s+((?:đã |vừa )?(?:nhắn tin|gửi|trả lời|nhắc đến)\s.*|(?:messaged you|sent (?:you )?an? |replied to you|mentioned you).*)$/i;

/** Splits "Lan đã nhắn tin cho bạn" into who and what; null when it does not name anyone. */
export function senderInNews(news: string): { name: string; text: string } | null {
  const found = SENDER_IN_NEWS.exec(news);
  if (!found) return null;
  const text = found[2].trim();
  return { name: found[1].trim(), text: text[0].toUpperCase() + text.slice(1) };
}

/** Facebook only knows its unread count about 45 seconds after it was opened. */
const SETTLE_MS = 75_000;
const LOWER_FOR_MS = 5_000;

/**
 * Follows one account's unread count. A title that blinks between "(3) Facebook" and something else
 * counts once, and what was unread before the page was opened does not count at all.
 */
export class UnreadCounter {
  private known = 0;
  private lower: { count: number; since: number } | null = null;
  private settledAt: number;

  constructor(now: number) {
    this.settledAt = now + SETTLE_MS;
  }

  /** The page or app was opened again: what it counts up to now is not news. */
  restart(now: number): void {
    this.settledAt = now + SETTLE_MS;
  }

  /** The user looks at the account. */
  seen(count: number): void {
    this.known = count;
    this.lower = null;
  }

  /** True when there is more than before. */
  update(count: number, now: number): boolean {
    if (this.lower && count > this.lower.count && now - this.lower.since >= LOWER_FOR_MS) {
      this.known = this.lower.count;
    }
    if (count > this.known) {
      this.known = count;
      this.lower = null;
      return now >= this.settledAt;
    }
    if (count === this.known) this.lower = null;
    else if (this.lower?.count !== count) this.lower = { count, since: now };
    return false;
  }
}

/** The same words in a title are the same message, unless the unread count grew as well. */
const SAME_NEWS_MS = 60_000;
/** A site blinks who wrote and how many are unread in turns, so the two arrive apart. */
const NAME_AND_COUNT_MS = 10_000;
const SAME_EVENT_MS = 8_000;
const KEPT_NEWS = 20;

/** Tells from one account's titles when something came in and, if the title says so, from whom. */
export class TitleNews {
  private readonly counter: UnreadCounter;
  private readonly seenAt = new Map<string, number>();
  private latest = { text: '', at: -Infinity };
  private grewAt = -Infinity;
  private toldAt = -Infinity;

  constructor(now: number) {
    this.counter = new UnreadCounter(now);
  }

  /** The page or app was opened again. */
  restart(now: number): void {
    this.counter.restart(now);
  }

  /** The user looks at the account. */
  seen(title: string, unread: number, now: number): void {
    const text = newsFromTitle(title);
    if (text) this.remember(text, now);
    if (!text || unread > 0) this.counter.seen(unread);
    this.grewAt = -Infinity;
  }

  /** What to tell about: the message in the title, '' when only the count grew, null for nothing. */
  update(title: string, unread: number, now: number): string | null {
    const text = newsFromTitle(title);
    // "Lan messaged you" without a number says nothing about how many are unread.
    if ((!text || unread > 0) && this.counter.update(unread, now)) this.grewAt = now;
    const before = text ? this.remember(text, now) : -Infinity;

    const grew = now - this.grewAt < NAME_AND_COUNT_MS;
    if (grew && now - this.toldAt < SAME_EVENT_MS) {
      // The number has caught up with what was already told.
      this.grewAt = -Infinity;
      return null;
    }
    if (text && (grew || now - before >= SAME_NEWS_MS)) return this.tell(text, now);
    if (this.grewAt !== now) return null;
    return now - this.latest.at < NAME_AND_COUNT_MS ? this.tell(this.latest.text, now) : '';
  }

  private tell(text: string, now: number): string {
    this.grewAt = -Infinity;
    this.toldAt = now;
    return text;
  }

  /** Returns when it was there before. */
  private remember(text: string, now: number): number {
    const before = this.seenAt.get(text) ?? -Infinity;
    this.seenAt.delete(text);
    this.seenAt.set(text, now);
    if (this.seenAt.size > KEPT_NEWS) this.seenAt.delete(this.seenAt.keys().next().value!);
    this.latest = { text, at: now };
    return before;
  }
}

/** Zalo's own pop-up: a small window in the corner. */
export function isZaloPopup(window: AppWindow, mainHwnd: number, scale: number): boolean {
  const width = window.width / scale;
  const height = window.height / scale;
  return (
    window.visible &&
    window.hwnd !== mainHwnd &&
    window.className === 'Chrome_WidgetWin_1' &&
    width >= 300 &&
    width <= 420 &&
    height >= 60 &&
    height <= 200
  );
}

/**
 * Telegram's own pop-up, which it uses unless told to leave notifications to Windows. Its size
 * follows Telegram's own scale setting. The low bar "hide all" above several of them is none.
 */
export function isTelegramPopup(window: AppWindow, mainHwnd: number, scale: number): boolean {
  const width = window.width / scale;
  const height = window.height / scale;
  return (
    window.visible &&
    window.hwnd !== mainHwnd &&
    /^Qt\d+QWindowTool(?!Tip)/.test(window.className) &&
    width >= 240 &&
    width <= 660 &&
    height >= 60 &&
    height <= 330 &&
    width / height > 1.4 &&
    width / height < 4.6
  );
}

/** The process that shows a notification, from the picture Zalo stores for it, or 0. */
export function toastPictureOwner(file: string): number {
  return Number(/^scoped_dir(\d+)_\d+[\\/]\d+\.png$/.exec(file)?.[1] ?? 0);
}

const PACKAGE_FOLDERS: Record<string, string> = {
  local: 'LocalState',
  temp: 'TempState',
  roaming: 'RoamingState'
};

/** The file behind the picture address in another app's notification, or null. */
export function toastPictureFile(source: string, appId: string, localAppData: string): string | null {
  if (/^[a-z]:[\\/]/i.test(source)) return path.win32.normalize(source);
  if (/^file:\/\/\//i.test(source)) {
    try {
      return fileURLToPath(source, { windows: true });
    } catch {
      return null;
    }
  }
  const inPackage = /^ms-appdata:\/\/\/(local|temp|roaming)\/(.+)$/i.exec(source);
  const family = appId.split('!')[0];
  if (!inPackage || !localAppData || !/^[\w.-]+$/.test(family)) return null;
  const folder = path.win32.join(
    localAppData,
    'Packages',
    family,
    PACKAGE_FOLDERS[inPackage[1].toLowerCase()]
  );
  let name: string;
  try {
    name = decodeURIComponent(inPackage[2]);
  } catch {
    name = inPackage[2];
  }
  const file = path.win32.join(folder, name);
  return file.startsWith(folder + path.win32.sep) ? file : null;
}

/** Whether a file lies in a folder, however the two are spelled. */
export function isInFolder(file: string, folder: string): boolean {
  const inside = path.win32.relative(folder.toLowerCase(), file.toLowerCase());
  return inside !== '' && !inside.startsWith('..') && !path.win32.isAbsolute(inside);
}

/**
 * Makes the picture of an app's own pop-up fit into ours: without the black rim around it, and
 * without its close button, which would do nothing there.
 */
export function tidyPopup({ width, height, pixels }: WindowImage, scale: number): WindowImage {
  const isBlack = (x: number, y: number): boolean => {
    const at = (y * width + x) * 4;
    return pixels[at] + pixels[at + 1] + pixels[at + 2] <= 12;
  };
  const most = Math.ceil(8 * scale);
  const every = (count: number, black: (i: number) => boolean): boolean => {
    let dark = 0;
    for (let i = 0; i < count; i += 1) if (black(i)) dark += 1;
    return dark >= count * 0.96;
  };
  let [left, top, right, bottom] = [0, 0, width, height];
  while (left < most && every(height, (y) => isBlack(left, y))) left += 1;
  while (width - right < most && every(height, (y) => isBlack(right - 1, y))) right -= 1;
  while (top < most && every(width, (x) => isBlack(x, top))) top += 1;
  while (height - bottom < most && every(width, (x) => isBlack(x, bottom - 1))) bottom -= 1;

  const cut = { width: right - left, height: bottom - top };
  const tidy = Buffer.alloc(cut.width * cut.height * 4);
  for (let y = 0; y < cut.height; y += 1) {
    const from = ((y + top) * width + left) * 4;
    pixels.copy(tidy, y * cut.width * 4, from, from + cut.width * 4);
  }

  const corner = Math.min(Math.round(30 * scale), cut.width, cut.height);
  const colors = new Map<number, number>();
  const eachInCorner = (act: (at: number) => void): void => {
    for (let y = 0; y < corner; y += 1) {
      for (let x = cut.width - corner; x < cut.width; x += 1) act((y * cut.width + x) * 4);
    }
  };
  eachInCorner((at) => {
    const color = tidy.readUInt32LE(at);
    colors.set(color, (colors.get(color) ?? 0) + 1);
  });
  const [background, count] = [...colors].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  // Only when what is there is a thin cross on one even colour.
  if (count > corner * corner * 0.6) eachInCorner((at) => tidy.writeUInt32LE(background, at));
  return { ...cut, pixels: tidy };
}

/** Whether something is drawn already, rather than one even colour. */
export function hasContent({ pixels }: WindowImage): boolean {
  const colors = new Set<number>();
  for (let at = 0; at + 4 <= pixels.length; at += 4 * 7) {
    colors.add(pixels.readUInt32LE(at));
    if (colors.size > 12) return true;
  }
  return false;
}

export interface ToastContent {
  /** The account, so it is clear whose notification this is. */
  title: string;
  lines: string[];
  /** `file:` address of the account's picture. */
  avatarUrl?: string;
  /** Who wrote what, in a part of its own below the account. */
  sender?: { name: string; text: string; pictureUrl?: string };
  /** `file:` address of a wide picture below the text. */
  previewUrl?: string;
  silent: boolean;
  /** Stays on the screen until answered or closed. */
  call: boolean;
}

function escapeXml(text: string): string {
  return (
    text
      // Characters XML does not allow, which would make Windows refuse the whole notification.
      .replace(/[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
  );
}

const LONGEST_LINE = 300;

/** The notification in Windows' own format, which has room for a round account picture. */
export function buildToastXml(content: ToastContent): string {
  const text = (line: string): string =>
    `<text>${escapeXml([...line].slice(0, LONGEST_LINE).join(''))}</text>`;
  // Windows shows three texts at most.
  const lines = [content.title, ...content.lines.filter(Boolean).slice(0, 2)].map(text).join('');
  const avatar = content.avatarUrl
    ? `<image placement="appLogoOverride" hint-crop="circle" src="${escapeXml(content.avatarUrl)}"/>`
    : '';
  const { sender } = content;
  const senderPicture = sender?.pictureUrl
    ? '<subgroup hint-weight="16" hint-textStacking="center">' +
      `<image src="${escapeXml(sender.pictureUrl)}" hint-crop="circle" hint-removeMargin="true"/></subgroup>`
    : '';
  const from = sender
    ? `<group>${senderPicture}<subgroup hint-textStacking="center">` +
      text(sender.name).replace('<text>', '<text hint-style="base">') +
      text(sender.text).replace(
        '<text>',
        '<text hint-style="captionSubtle" hint-wrap="true" hint-maxLines="3">'
      ) +
      '</subgroup></group>'
    : '';
  const preview = content.previewUrl ? `<image src="${escapeXml(content.previewUrl)}"/>` : '';
  const actions = content.call
    ? '<actions><action content="Mở" arguments="open"/>' +
      '<action content="Bỏ qua" arguments="dismiss" activationType="system"/></actions>'
    : '';
  return (
    `<toast${content.call ? ' scenario="incomingCall"' : ''}>` +
    `<visual><binding template="ToastGeneric">${avatar}${lines}${from}${preview}</binding></visual>` +
    actions +
    (content.silent ? '<audio silent="true"/>' : '') +
    '</toast>'
  );
}
