import type { PlatformDefinition, PlatformId } from './types';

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
  'telegram'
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
        label: 'Zalo PC App (Chính chủ)',
        url: 'native://zalo-pc',
        description: 'Chạy ứng dụng Zalo.exe thật 100% nhúng vào giao diện — đa tài khoản không cần Sandboxie, lưu dữ liệu gọn trên ổ C:/D: (tùy chọn đồng bộ ổ Network)'
      },
      {
        id: 'zalo-web',
        label: 'Zalo Web',
        url: 'https://chat.zalo.me/',
        description: 'Chạy phiên bản Zalo Web trong khung trình duyệt độc lập (dự phòng khi máy chưa cài Zalo PC)'
      },
      {
        id: 'zalo-oa',
        label: 'Zalo Official Account',
        url: 'https://oa.zalo.me/manage/oa',
        description: 'Quản trị Zalo OA & tin nhắn khách hàng'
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
        url: 'https://www.messenger.com/',
        description: 'Tập trung nhắn tin & gọi điện Messenger'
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
  }
};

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
