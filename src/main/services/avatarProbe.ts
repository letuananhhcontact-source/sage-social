import type { PlatformId } from '@shared/types';

/** The cookie that names the signed-in user. The value is the public profile number. */
export const USER_ID_COOKIES: Partial<Record<PlatformId, { domain: string; names: string[] }>> = {
  // `i_user` is set while someone uses Facebook as one of their Pages.
  facebook: { domain: 'facebook.com', names: ['i_user', 'c_user'] },
  instagram: { domain: 'instagram.com', names: ['ds_user_id'] },
  threads: { domain: 'threads.com', names: ['ds_user_id'] }
};

/** Where each platform keeps profile pictures. A link from anywhere else is not used. */
const PICTURE_LINKS: Record<PlatformId, RegExp> = {
  zalo: /^https:\/\/[\w.-]+\.(?:zadn|zdn)\.vn\/(?!default$)/,
  facebook: /^https:\/\/[\w.-]+\.fbcdn\.net\//,
  instagram: /^https:\/\/[\w.-]+\.(?:fbcdn\.net|cdninstagram\.com)\//,
  threads: /^https:\/\/[\w.-]+\.(?:fbcdn\.net|cdninstagram\.com)\//,
  linkedin: /^https:\/\/media\.licdn\.com\/.*profile-displayphoto/,
  telegram: /^data:image\//,
  whatsapp: /^(?:https:\/\/[\w.-]+\.whatsapp\.net\/|data:image\/)/,
  line: /^https:\/\/[\w.-]+\.line-scdn\.net\//,
  x: /^https:\/\/pbs\.twimg\.com\/profile_images\//,
  tiktok: /^https:\/\/[\w.-]+\.(?:tiktokcdn(?:-[a-z]+)?|ttwstatic|ibyteimg)\.com\//,
  discord: /^https:\/\/cdn\.discordapp\.com\/avatars\//,
  web: /^(?:https?:\/\/|data:image\/)/
};

export function isPictureLink(platform: PlatformId, link: unknown): link is string {
  return typeof link === 'string' && link.length < 400_000 && PICTURE_LINKS[platform].test(link);
}

/**
 * Same picture, same key. Links carry signatures, sizes and a nearby server's name that change
 * from day to day; the path does not. A site's icon may be versioned in the query, so it stays.
 */
export function pictureKey(platform: PlatformId, link: string): string {
  if (link.startsWith('data:')) return `${link.length}:${link.slice(-48)}`;
  const url = new URL(link);
  return platform === 'web' ? url.href : url.pathname;
}

/** Asks for a picture sharp enough for a high-DPI sidebar, where the size is part of the link. */
export function betterSize(platform: PlatformId, link: string): string {
  if (platform === 'x') return link.replace(/_(?:mini|normal|bigger)(\.\w+)$/, '_200x200$1');
  if (platform === 'discord') return `${link.split('?')[0].replace(/\.gif$/, '.webp')}?size=128`;
  return link;
}

/**
 * Finds the picture next to a known user number in the data Meta's pages carry. It must belong to
 * the same record: braces between the two would mean it is somebody else's.
 */
export function findOwnMetaPicture(text: string, userId: string): string | null {
  const id = `"(?:id|pk|USER_ID)":"${userId}"`;
  const picture =
    '"(?:profile_picture|profilePicLarge|profilePicMedium|profile_pic_url)":(?:\\{"uri":)?"(https:[^"]+)"';
  const sameRecord = '[^{}]{0,1500}';
  const hit =
    new RegExp(`${id}${sameRecord}${picture}`).exec(text) ||
    new RegExp(`${picture}\\}?${sameRecord}${id}`).exec(text);
  if (!hit) return null;
  try {
    return JSON.parse(`"${hit[1]}"`) as string;
  } catch {
    return null;
  }
}

/**
 * Runs inside the account's page, apart from its scripts, and only reads. It returns a picture
 * only when there is exactly one candidate in the page's own navigation: a friend's face on the
 * wrong account would be worse than initials.
 */
function probeOwnPicture(
  platform: PlatformId,
  userId: string
): string | null | Promise<string | null> {
  const NOT_NAVIGATION =
    '#main,main,article,[role="main"],[role="dialog"],[role="menu"],[role="grid"],[role="listbox"]';

  const linkOf = (el: Element): string =>
    (el as HTMLImageElement).currentSrc ||
    el.getAttribute('src') ||
    el.getAttribute('href') ||
    el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
    '';

  const onlyOne = (selector: string, looksRight: RegExp): string | null => {
    const found = new Map<string, Element>();
    for (const el of Array.from(document.querySelectorAll(selector))) {
      if (el.closest(NOT_NAVIGATION)) continue;
      const link = linkOf(el);
      if (looksRight.test(link)) found.set(link, el);
    }
    if (found.size !== 1) return null;
    const [[link, el]] = Array.from(found);
    if (!link.startsWith('blob:')) return link;
    // A blob link means nothing outside this page, so its pixels are copied instead.
    const img = el as HTMLImageElement;
    if (!img.naturalWidth) return null;
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(side, 160);
    canvas
      .getContext('2d')
      ?.drawImage(
        img,
        (img.naturalWidth - side) / 2,
        (img.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        canvas.width,
        canvas.height
      );
    return canvas.toDataURL('image/jpeg', 0.9);
  };

  const inMetaData = (): string | null => {
    if (!userId) return null;
    for (const script of Array.from(document.querySelectorAll('script:not([src])'))) {
      const text = script.textContent || '';
      if (!text.includes(userId)) continue;
      const link = findOwnMetaPicture(text, userId);
      if (link) return link;
    }
    return null;
  };

  /** WhatsApp keeps a list of everyone's picture links; ours is found by our own number in it. */
  const inWhatsAppData = async (): Promise<string | null> => {
    const ownId = (key: string, domain: string): string | null => {
      const [, id] = /^"?(\d+)[:@]/.exec(localStorage.getItem(key) || '') ?? [];
      return id ? `${id}@${domain}` : null;
    };
    const ids = [ownId('WALid', 'lid'), ownId('last-wid-md', 'c.us')].filter((id) => id !== null);
    const known = await indexedDB.databases();
    if (ids.length === 0 || !known.some((db) => db.name === 'model-storage')) return null;
    const settled = <T>(request: IDBRequest<T>): Promise<T> =>
      new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await settled(indexedDB.open('model-storage'));
    try {
      const pictures = db.transaction('profile-pic-thumb').objectStore('profile-pic-thumb');
      const found = await Promise.all(ids.map((id) => settled(pictures.get(id))));
      const own = found.find((picture) => picture?.eurl || picture?.previewEurl);
      return own ? own.eurl || own.previewEurl : null;
    } finally {
      db.close();
    }
  };

  switch (platform) {
    case 'facebook':
      if (!userId) return null;
      return inMetaData() || onlyOne('[role="banner"] svg image', /^https:.*fbcdn\.net\//);
    case 'instagram':
      if (!userId) return null;
      return (
        inMetaData() || onlyOne('a[href^="/"] img[alt]', /^https:.*(?:cdninstagram\.com|fbcdn\.net)\//)
      );
    case 'threads':
      return inMetaData();
    case 'linkedin':
      return onlyOne(
        'img.global-nav__me-photo, header img, nav img',
        /^https:\/\/media\.licdn\.com\/.*profile-displayphoto/
      );
    case 'x':
      return onlyOne(
        '[data-testid="SideNav_AccountSwitcher_Button"] img, [data-testid="DashButton_ProfileIcon_Link"] img',
        /profile_images/
      );
    case 'discord':
      return onlyOne('section[class*="panels"] img, section[aria-label] img', /\/avatars\/\d+\//);
    case 'whatsapp':
      return inWhatsAppData()
        .catch(() => null)
        .then((link) => link || onlyOne('header img', /^(?:blob:|https:.*whatsapp\.net\/)/));
    case 'line':
      return onlyOne('header img, nav img, aside img', /line-scdn\.net\//);
    case 'zalo':
      return onlyOne('.nav__tabs__zalo img, #main-tab .zavatar-container img', /\.(?:zadn|zdn)\.vn\//);
    case 'telegram': {
      // Both Telegram web apps keep the signed-in user's small picture here for their account menu.
      const slot = new URLSearchParams(location.search).get('account') || '1';
      const stored = JSON.parse(localStorage.getItem(`account${slot}`) || '{}') as {
        avatarUri?: string;
      };
      return stored.avatarUri || null;
    }
    case 'tiktok': {
      const data = document.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__')?.textContent;
      const user = data
        ? (
            JSON.parse(data) as {
              __DEFAULT_SCOPE__?: Record<string, { user?: { avatarUri?: string | string[] } }>;
            }
          ).__DEFAULT_SCOPE__?.['webapp.app-context']?.user
        : undefined;
      const fromData = Array.isArray(user?.avatarUri) ? user.avatarUri[0] : user?.avatarUri;
      return (
        fromData ||
        onlyOne('[data-e2e="nav-profile"] img, [data-e2e="profile-icon"] img', /^https:/)
      );
    }
    case 'web': {
      const icons = Array.from(
        document.querySelectorAll<HTMLLinkElement>('link[rel~="apple-touch-icon"], link[rel~="icon"]')
      ).filter((icon) => icon.href);
      const score = (icon: HTMLLinkElement): number => {
        const size = parseInt(icon.sizes.value, 10) || (/svg/.test(icon.type) ? 128 : 0);
        return (icon.rel.includes('apple') ? 180 : 0) + (size > 256 ? 0 : size);
      };
      icons.sort((a, b) => score(b) - score(a));
      return icons[0]?.href || new URL('/favicon.ico', location.href).href;
    }
  }
}

export function buildAvatarProbe(platform: PlatformId, userId: string): string {
  return `(async () => {
    ${findOwnMetaPicture.toString()}
    ${probeOwnPicture.toString()}
    try { return await ${probeOwnPicture.name}(${JSON.stringify(platform)}, ${JSON.stringify(userId)}); }
    catch { return null; }
  })()`;
}

/** Goes by the content: servers label pictures loosely, and an error page is not a picture. */
export function sniffImageType(bytes: Buffer): string | null {
  const ascii = (from: number, to: number): string => bytes.toString('latin1', from, to);
  if (bytes.length < 16) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
  if (ascii(1, 4) === 'PNG') return 'image/png';
  if (ascii(0, 4) === 'GIF8') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp' && /avif|avis/.test(ascii(8, 24))) return 'image/avif';
  if (bytes.readUInt32LE(0) === 0x00010000) return 'image/x-icon';
  if (/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/.test(ascii(0, 1_000))) {
    return 'image/svg+xml';
  }
  return null;
}
