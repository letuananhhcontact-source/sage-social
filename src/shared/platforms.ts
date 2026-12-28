import type { PlatformDefinition, PlatformId, SocialAccount } from './types';

export const SHARED_OAUTH_HOST_SUFFIXES = [
  'accounts.google.com',
  'appleid.apple.com',
  'login.microsoftonline.com',
  'login.live.com',
  'github.com'
];

export const PLATFORM_ORDER: PlatformId[] = [
  'zalo',
  'facebook',
  'instagram',
  'linkedin',
  'telegram',
  'whatsapp',
  'line',
  'x',
  'tiktok',
  'threads',
  'discord',
  'web'
];

export const PLATFORMS: Record<PlatformId, PlatformDefinition> = {
  zalo: {
    id: 'zalo',
    name: 'Zalo',
    shortName: 'Zalo',
    defaultUrl: 'https://chat.zalo.me/',
    variants: [
      {
        id: 'zalo-native',
        label: 'Zalo PC',
        url: 'native://zalo-pc',
        description: 'Dùng Zalo PC đã cài trên máy, mỗi tài khoản một cửa sổ riêng ngay trong app.'
      },
      {
        id: 'zalo-web',
        label: 'Zalo Web',
        url: 'https://chat.zalo.me/',
        description: 'Dùng bản web chat.zalo.me, khi máy chưa cài Zalo PC.'
      },
      {
        id: 'zalo-oa',
        label: 'Zalo Official Account',
        url: 'https://oa.zalo.me/manage/oa',
        description: 'Trang quản trị Zalo OA và tin nhắn khách hàng.'
      }
    ],
    accentHex: '#0068FF',
    accentRgb: '0, 104, 255',
    secondaryRgb: '56, 189, 248',
    glowGradient: 'linear-gradient(135deg, #0068FF 0%, #38BDF8 100%)',
    keepAliveDefault: true,
    chatVaultPriority: true,
    allowedPopupHostSuffixes: [
      'zalo.me',
      'zaloapp.com',
      'zadn.vn',
      'zdn.vn',
      'zalo.vn'
    ]
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook',
    shortName: 'FB',
    defaultUrl: 'https://www.facebook.com/',
    variants: [
      {
        id: 'fb-main',
        label: 'Facebook',
        url: 'https://www.facebook.com/',
        description: 'Bảng tin, Messenger tích hợp, Reels, Fanpage & Marketplace'
      },
      {
        id: 'fb-messenger',
        label: 'Messenger',
        // messenger.com closed in April 2026; its chats now live here.
        url: 'https://www.facebook.com/messages/',
        description: 'Mở thẳng phần tin nhắn Messenger trong Facebook.'
      },
      {
        id: 'fb-business',
        label: 'Meta Business Suite',
        url: 'https://business.facebook.com/',
        description: 'Quản lý inbox đa kênh, quảng cáo & lịch đăng bài'
      }
    ],
    accentHex: '#1877F2',
    accentRgb: '24, 119, 242',
    secondaryRgb: '96, 165, 250',
    glowGradient: 'linear-gradient(135deg, #1877F2 0%, #60A5FA 100%)',
    keepAliveDefault: true,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: [
      'facebook.com',
      'fb.com',
      'fb.watch',
      'fb.gg',
      'fbsbx.com',
      'messenger.com',
      'm.me',
      'meta.com',
      'fbcdn.net',
      'instagram.com'
    ]
  },
  instagram: {
    id: 'instagram',
    name: 'Instagram',
    shortName: 'IG',
    defaultUrl: 'https://www.instagram.com/',
    variants: [
      {
        id: 'ig-main',
        label: 'Instagram',
        url: 'https://www.instagram.com/',
        description: 'Feed, Stories, Reels, Direct Messages & đăng bài'
      },
      {
        id: 'ig-direct',
        label: 'Instagram Direct',
        url: 'https://www.instagram.com/direct/inbox/',
        description: 'Mở thẳng hộp thư tin nhắn Direct'
      }
    ],
    accentHex: '#E1306C',
    accentRgb: '225, 48, 108',
    secondaryRgb: '251, 146, 60',
    glowGradient: 'linear-gradient(135deg, #F58529 0%, #DD2A7B 55%, #8134AF 100%)',
    keepAliveDefault: true,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: [
      'instagram.com',
      'facebook.com',
      'meta.com',
      'cdninstagram.com',
      'fbcdn.net',
      'fbsbx.com'
    ]
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn',
    shortName: 'IN',
    defaultUrl: 'https://www.linkedin.com/feed/',
    variants: [
      {
        id: 'li-feed',
        label: 'LinkedIn',
        url: 'https://www.linkedin.com/feed/',
        description: 'Feed, Messaging, Jobs, Network & Company Pages'
      },
      {
        id: 'li-messaging',
        label: 'LinkedIn Messaging',
        url: 'https://www.linkedin.com/messaging/',
        description: 'Mở thẳng hộp thư trao đổi công việc'
      },
      {
        id: 'li-sales',
        label: 'Sales Navigator',
        url: 'https://www.linkedin.com/sales/home',
        description: 'Không gian Sales Navigator cho B2B'
      }
    ],
    accentHex: '#0A66C2',
    accentRgb: '10, 102, 194',
    secondaryRgb: '56, 152, 236',
    glowGradient: 'linear-gradient(135deg, #0A66C2 0%, #3898EC 100%)',
    keepAliveDefault: false,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: [
      'linkedin.com',
      'licdn.com'
    ]
  },
  telegram: {
    id: 'telegram',
    name: 'Telegram',
    shortName: 'TG',
    defaultUrl: 'https://web.telegram.org/a/',
    variants: [
      {
        id: 'tg-app',
        label: 'Ứng dụng Telegram',
        url: 'native://telegram',
        description: 'Dùng Telegram Desktop đã cài trên máy, mỗi tài khoản một cửa sổ riêng ngay trong app.'
      },
      {
        id: 'tg-web-a',
        label: 'Telegram Web A',
        url: 'https://web.telegram.org/a/',
        description: 'Giao diện Web A hiện đại, mượt, hỗ trợ đầy đủ tính năng'
      },
      {
        id: 'tg-web-k',
        label: 'Telegram Web K',
        url: 'https://web.telegram.org/k/',
        description: 'Giao diện Web K nhẹ & tối ưu tốc độ'
      }
    ],
    accentHex: '#229ED9',
    accentRgb: '34, 158, 217',
    secondaryRgb: '103, 232, 249',
    glowGradient: 'linear-gradient(135deg, #229ED9 0%, #67E8F9 100%)',
    keepAliveDefault: true,
    chatVaultPriority: true,
    allowedPopupHostSuffixes: [
      'telegram.org',
      'telegram.me',
      't.me',
      'telegra.ph',
      'telesco.pe'
    ]
  },
  whatsapp: {
    id: 'whatsapp',
    name: 'WhatsApp',
    shortName: 'WA',
    defaultUrl: 'https://web.whatsapp.com/',
    variants: [
      {
        id: 'wa-app',
        label: 'Ứng dụng WhatsApp',
        url: 'native://whatsapp',
        description: 'Dùng WhatsApp đã cài trên máy, mở ngay trong app. Mỗi máy đăng nhập được một số.'
      },
      {
        id: 'wa-web',
        label: 'WhatsApp Web',
        url: 'https://web.whatsapp.com/',
        description: 'Dành cho số thứ hai trở đi. Đăng nhập bằng mã QR quét từ điện thoại.'
      }
    ],
    accentHex: '#25D366',
    accentRgb: '37, 211, 102',
    secondaryRgb: '18, 140, 126',
    glowGradient: 'linear-gradient(135deg, #25D366 0%, #128C7E 100%)',
    keepAliveDefault: true,
    chatVaultPriority: true,
    allowedPopupHostSuffixes: ['whatsapp.com', 'whatsapp.net']
  },
  line: {
    id: 'line',
    name: 'LINE',
    shortName: 'LINE',
    defaultUrl: 'https://chat.line.biz/',
    variants: [
      {
        id: 'line-app',
        label: 'Ứng dụng LINE',
        url: 'native://line',
        description: 'Dùng LINE đã cài trên máy, mở ngay trong app. Mỗi máy đăng nhập được một tài khoản.'
      },
      {
        id: 'line-oa-chat',
        label: 'LINE OA Chat',
        url: 'https://chat.line.biz/',
        description: 'Trả lời khách trong LINE Official Account.'
      },
      {
        id: 'line-oa-manager',
        label: 'LINE OA Manager',
        url: 'https://manager.line.biz/',
        description: 'Quản lý LINE Official Account: tin gửi hàng loạt, thẻ, thống kê.'
      }
    ],
    accentHex: '#06C755',
    accentRgb: '6, 199, 85',
    secondaryRgb: '74, 222, 128',
    glowGradient: 'linear-gradient(135deg, #06C755 0%, #4ADE80 100%)',
    keepAliveDefault: true,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: ['line.biz', 'line.me', 'line-scdn.net', 'line-apps.com']
  },
  x: {
    id: 'x',
    name: 'X',
    shortName: 'X',
    defaultUrl: 'https://x.com/home',
    variants: [
      {
        id: 'x-home',
        label: 'X',
        url: 'https://x.com/home',
        description: 'Bảng tin, thông báo, tin nhắn và đăng bài.'
      },
      {
        id: 'x-messages',
        label: 'Tin nhắn X',
        url: 'https://x.com/messages',
        description: 'Mở thẳng hộp thư tin nhắn.'
      }
    ],
    accentHex: '#0F1419',
    accentRgb: '83, 100, 113',
    secondaryRgb: '29, 155, 240',
    glowGradient: 'linear-gradient(135deg, #0F1419 0%, #536471 100%)',
    keepAliveDefault: false,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: ['x.com', 'twitter.com']
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    shortName: 'TT',
    defaultUrl: 'https://www.tiktok.com/',
    variants: [
      {
        id: 'tt-main',
        label: 'TikTok',
        url: 'https://www.tiktok.com/',
        description: 'Xem video, bình luận và thông báo.'
      },
      {
        id: 'tt-messages',
        label: 'Tin nhắn',
        url: 'https://www.tiktok.com/messages',
        description: 'Mở thẳng hộp thư tin nhắn.'
      },
      {
        id: 'tt-studio',
        label: 'TikTok Studio',
        url: 'https://www.tiktok.com/tiktokstudio',
        description: 'Đăng video, xem số liệu và quản lý bình luận.'
      }
    ],
    accentHex: '#FE2C55',
    accentRgb: '254, 44, 85',
    secondaryRgb: '37, 244, 238',
    glowGradient: 'linear-gradient(135deg, #25F4EE 0%, #FE2C55 100%)',
    keepAliveDefault: false,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: ['tiktok.com']
  },
  threads: {
    id: 'threads',
    name: 'Threads',
    shortName: 'TH',
    defaultUrl: 'https://www.threads.com/',
    variants: [
      {
        id: 'th-main',
        label: 'Threads',
        url: 'https://www.threads.com/',
        description: 'Bảng tin, thông báo và tin nhắn Threads. Đăng nhập bằng tài khoản Instagram.'
      }
    ],
    accentHex: '#101010',
    accentRgb: '100, 100, 104',
    secondaryRgb: '160, 160, 164',
    glowGradient: 'linear-gradient(135deg, #101010 0%, #646468 100%)',
    keepAliveDefault: false,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: [
      'threads.com',
      'threads.net',
      'instagram.com',
      'facebook.com',
      'meta.com'
    ]
  },
  discord: {
    id: 'discord',
    name: 'Discord',
    shortName: 'DC',
    defaultUrl: 'https://discord.com/app',
    variants: [
      {
        id: 'dc-app',
        label: 'Discord',
        url: 'https://discord.com/app',
        description: 'Máy chủ, tin nhắn riêng và phòng thoại.'
      }
    ],
    accentHex: '#5865F2',
    accentRgb: '88, 101, 242',
    secondaryRgb: '129, 140, 248',
    glowGradient: 'linear-gradient(135deg, #5865F2 0%, #818CF8 100%)',
    keepAliveDefault: true,
    chatVaultPriority: false,
    allowedPopupHostSuffixes: ['discord.com', 'discordapp.com']
  },
  web: {
    id: 'web',
    name: 'Trang web',
    shortName: 'WEB',
    defaultUrl: 'about:blank',
    variants: [
      {
        id: 'web-site',
        label: 'Trang web',
        url: 'about:blank',
        description: 'Bất kỳ trang nào có bản web, mỗi tài khoản một phiên đăng nhập riêng.'
      }
    ],
    accentHex: '#64748B',
    accentRgb: '100, 116, 139',
    secondaryRgb: '148, 163, 184',
    glowGradient: 'linear-gradient(135deg, #64748B 0%, #94A3B8 100%)',
    keepAliveDefault: false,
    chatVaultPriority: false,
    // The account's own site is added when a popup is checked.
    allowedPopupHostSuffixes: []
  }
};

export interface DesktopAppInfo {
  variantId: string;
  platform: PlatformId;
  /** The app's own name, for messages and buttons. */
  name: string;
  /** The app keeps one sign-in per Windows user, so only one account here can use it. */
  singleAccount: boolean;
  downloadUrl: string;
}

/**
 * Windows apps that run inside the window, by the variant that uses them. Zalo PC is not listed:
 * it has a manager of its own. The other platforms have no Windows app that does more than their
 * website.
 */
export const DESKTOP_APPS: Record<string, DesktopAppInfo> = {
  'wa-app': {
    variantId: 'wa-app',
    platform: 'whatsapp',
    name: 'WhatsApp',
    singleAccount: true,
    downloadUrl: 'https://www.whatsapp.com/download'
  },
  'tg-app': {
    variantId: 'tg-app',
    platform: 'telegram',
    name: 'Telegram',
    singleAccount: false,
    downloadUrl: 'https://desktop.telegram.org/'
  },
  'line-app': {
    variantId: 'line-app',
    platform: 'line',
    name: 'LINE',
    singleAccount: true,
    downloadUrl: 'https://line.me/en/'
  }
};

type AccountType = Pick<SocialAccount, 'platform' | 'variantId'>;

export function desktopAppOf(account: AccountType | null | undefined): DesktopAppInfo | null {
  const app = account ? DESKTOP_APPS[account.variantId] : undefined;
  return app && app.platform === account!.platform ? app : null;
}

/** What an account runs in: a page, its own Zalo PC, or another app installed on this PC. */
export function accountKind(account: AccountType): 'web' | 'zalo-pc' | 'desktop-app' {
  if (account.platform === 'zalo' && account.variantId === 'zalo-native') return 'zalo-pc';
  return desktopAppOf(account) ? 'desktop-app' : 'web';
}

/** WhatsApp, Telegram and LINE keep their own data, which never goes to the Network Drive. */
export function isSyncedAccount(account: AccountType): boolean {
  return accountKind(account) !== 'desktop-app';
}

/** The account that already uses an app which allows only one, if any. */
export function accountUsingApp(
  accounts: SocialAccount[],
  variantId: string,
  exceptId?: string
): SocialAccount | undefined {
  if (!DESKTOP_APPS[variantId]?.singleAccount) return undefined;
  return accounts.find((a) => a.id !== exceptId && desktopAppOf(a)?.variantId === variantId);
}

export const ACCOUNT_ACCENT_SWATCHES = [
  '#0068FF',
  '#1877F2',
  '#E1306C',
  '#F97316',
  '#10B981',
  '#06B6D4',
  '#0A66C2',
  '#EC4899',
  '#EAB308',
  '#6366F1'
];

export function resolveAccountStartUrl(platform: PlatformId, variantId?: string, customUrl?: string): string {
  if (customUrl && /^https?:\/\//i.test(customUrl)) {
    return customUrl;
  }
  const def = PLATFORMS[platform];
  const variant = def.variants.find((v) => v.id === variantId);
  return variant ? variant.url : def.defaultUrl;
}

/** `https://login.shop.com.vn/x` -> `shop.com.vn`: what counts as "the same site". */
export function siteOf(rawUrl: string): string {
  try {
    const labels = new URL(rawUrl).hostname.toLowerCase().split('.');
    const secondLevel = /^(?:com?|net|org|gov|edu|ac)$/;
    const keep = labels.at(-1)?.length === 2 && secondLevel.test(labels.at(-2) ?? '') ? 3 : 2;
    return labels.slice(-keep).join('.');
  } catch {
    return '';
  }
}

export interface BrowserSignInConfig {
  /** Sites whose cookies make up the session; the first one holds `cookie`. */
  sites: string[];
  /** Exists only while someone is signed in. */
  cookie?: string;
}

const BROWSER_SIGN_IN: Partial<Record<PlatformId, BrowserSignInConfig>> = {
  facebook: { sites: ['facebook.com', 'messenger.com'], cookie: 'c_user' },
  instagram: { sites: ['instagram.com'], cookie: 'sessionid' },
  threads: { sites: ['threads.com', 'threads.net', 'instagram.com'], cookie: 'sessionid' },
  linkedin: { sites: ['linkedin.com'], cookie: 'li_at' },
  x: { sites: ['x.com', 'twitter.com'], cookie: 'auth_token' },
  tiktok: { sites: ['tiktok.com'], cookie: 'sessionid' },
  line: { sites: ['line.biz', 'line.me'] }
};

/** How to sign this account in through Chrome or Edge, or null when it has no use for that. */
export function browserSignInOf(
  account: AccountType & { customUrl?: string }
): BrowserSignInConfig | null {
  if (accountKind(account) !== 'web') return null;
  if (account.platform !== 'web') return BROWSER_SIGN_IN[account.platform] ?? null;
  const site = siteOf(account.customUrl ?? '');
  return site ? { sites: [site] } : null;
}

/** Google's sign-in pages, which refuse to work inside any app that embeds a browser. */
export function isGoogleSignIn(rawUrl: string): boolean {
  try {
    const { hostname, pathname } = new URL(rawUrl);
    return /^accounts\.google\.(?:com|(?:com?\.)?[a-z]{2})$/.test(hostname) && !/^\/logout/i.test(pathname);
  } catch {
    return false;
  }
}

/** Turns what someone types ("shopee.vn") into a web address, or null when it is not one. */
export function normalizeSiteUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
    url.username = '';
    url.password = '';
    return url.href;
  } catch {
    return null;
  }
}

/** Platforms the sidebar lists, in order: those that have at least one account. */
export function platformsInUse(accounts: { platform: PlatformId }[]): PlatformId[] {
  return PLATFORM_ORDER.filter((id) => accounts.some((account) => account.platform === id));
}
