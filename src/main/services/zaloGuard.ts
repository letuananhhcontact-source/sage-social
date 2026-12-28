import { PLATFORMS, SHARED_OAUTH_HOST_SUFFIXES, siteOf } from '@shared/platforms';
import type { AccountFingerprint, PlatformId } from '@shared/types';

export type PopupNavigationDecision = 'in-app-popup' | 'external' | 'deny';

export interface PopupNavigationResult {
  decision: PopupNavigationDecision;
  resolvedUrl: string;
}

const LINK_SHIM_HOSTS = new Set<string>([
  'l.facebook.com',
  'lm.facebook.com',
  'l.messenger.com',
  'l.instagram.com',
  'l.threads.com',
  'l.threads.net'
]);

const SAFE_EXTERNAL_PROTOCOLS = new Set<string>(['http:', 'https:', 'mailto:', 'tel:']);

const CALL_POPUP_REGEX = /groupcall|videocall|video_call|audio_call|\/calls?\b|rtc|voip/i;

const GRANTED_PERMISSIONS = new Set<string>([
  'notifications',
  'media',
  'microphone',
  'camera',
  'audioCapture',
  'videoCapture',
  'display-capture',
  'persistent-storage',
  'storage-access',
  'top-level-storage-access',
  'clipboard-read',
  'clipboard-write',
  'clipboard-sanitized-write',
  'fullscreen',
  'mediaKeySystem',
  'window-management',
  'window-placement',
  'background-sync',
  'pointerLock',
  'speaker-selection',
  'idle-detection',
  'local-fonts',
  'screen-wake-lock'
]);

/**
 * Generates an immutable, authentic Windows Chrome browser fingerprint
 * stripped of any Electron or custom app tokens so Zalo, Facebook, Instagram,
 * LinkedIn, and Telegram treat the session as a standard Chrome desktop browser.
 */
export function createAccountFingerprint(rawChromiumVersion?: string): AccountFingerprint {
  const fullVersion = normalizeChromiumVersion(rawChromiumVersion);
  const major = fullVersion.split('.')[0] || '134';

  return {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    chromeMajor: major,
    secChUa: `"Chromium";v="${major}", "Google Chrome";v="${major}", "Not:A-Brand";v="24"`,
    secChUaFullVersionList: `"Chromium";v="${fullVersion}", "Google Chrome";v="${fullVersion}", "Not:A-Brand";v="24.0.0.0"`,
    platform: '"Windows"',
    createdAt: new Date().toISOString()
  };
}

function normalizeChromiumVersion(raw?: string): string {
  if (!raw) return '134.0.6998.179';
  const match = raw.match(/^(\d+\.\d+\.\d+\.\d+)/);
  if (match) return match[1];
  const majorMatch = raw.match(/^(\d+)/);
  if (majorMatch) return `${majorMatch[1]}.0.0.0`;
  return '134.0.6998.179';
}

/**
 * Rewrites User-Agent and Sec-CH-UA headers to match the account's pinned
 * Chrome fingerprint cleanly without altering cookies or platform auth headers.
 * Skips injecting Sec-CH-UA* headers on CORS preflight OPTIONS requests.
 */
export function sanitizeRequestHeaders(
  headers: Record<string, string>,
  fingerprint: AccountFingerprint,
  method?: string
): Record<string, string> {
  const next: Record<string, string> = { ...headers };
  const lowerKeyMap = new Map<string, string>();
  for (const key of Object.keys(next)) {
    lowerKeyMap.set(key.toLowerCase(), key);
  }

  const setHeader = (canonical: string, value: string): void => {
    const existing = lowerKeyMap.get(canonical.toLowerCase());
    if (existing && existing !== canonical) {
      delete next[existing];
    }
    next[canonical] = value;
  };

  setHeader('User-Agent', fingerprint.userAgent);

  if (method?.toUpperCase() !== 'OPTIONS') {
    setHeader('Sec-CH-UA', fingerprint.secChUa);
    setHeader('Sec-CH-UA-Mobile', '?0');
    setHeader('Sec-CH-UA-Platform', fingerprint.platform);

    if (lowerKeyMap.has('sec-ch-ua-full-version-list')) {
      setHeader('Sec-CH-UA-Full-Version-List', fingerprint.secChUaFullVersionList);
    }
  }

  return next;
}

export function isSafeExternalUrl(rawUrl: string): boolean {
  if (!rawUrl || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

export function isCallPopupUrl(url: string): boolean {
  return Boolean(url && CALL_POPUP_REGEX.test(url));
}

/**
 * Unwraps Meta link-shim redirector URLs (`l.facebook.com`, `lm.facebook.com`,
 * `l.messenger.com`, `l.instagram.com`, `l.threads.com`) so external destinations open cleanly in
 * the system browser instead of getting trapped in a chromeless session popup.
 */
export function unwrapLinkShimUrl(rawUrl: string): {
  unwrapped: boolean;
  targetUrl: string;
} {
  let current = rawUrl.trim();
  let unwrapped = false;

  for (let depth = 0; depth < 2; depth += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      break;
    }
    const host = parsed.hostname.toLowerCase();
    if (!LINK_SHIM_HOSTS.has(host)) {
      break;
    }
    unwrapped = true;
    const nested = parsed.searchParams.get('u');
    if (!nested || !nested.trim()) {
      return { unwrapped: true, targetUrl: current };
    }
    current = nested.trim();
  }

  return { unwrapped, targetUrl: current };
}

/**
 * Decides whether a window.open / target="_blank" / popup navigation should open
 * in a session-bound in-app popup (OAuth, 2FA, Messenger/Zalo/Instagram voice-video
 * call windows, media viewers) or in the user's default system browser, returning
 * the unwrapped destination URL for link-shim redirectors.
 */
export function resolvePopupNavigation(
  platform: PlatformId,
  targetUrl: string,
  openExternalInBrowser = true,
  ownSiteUrl?: string
): PopupNavigationResult {
  if (!targetUrl) return { decision: 'deny', resolvedUrl: '' };
  const trimmed = targetUrl.trim();

  if (
    trimmed === 'about:blank' ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('about:blank#')
  ) {
    return { decision: 'in-app-popup', resolvedUrl: trimmed };
  }

  const shim = unwrapLinkShimUrl(trimmed);
  const candidate = shim.targetUrl;

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { decision: 'deny', resolvedUrl: '' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    if (parsed.protocol === 'mailto:' || parsed.protocol === 'tel:') {
      return { decision: 'external', resolvedUrl: candidate };
    }
    return { decision: 'deny', resolvedUrl: '' };
  }

  const host = parsed.hostname.toLowerCase();
  // A bare link-shim without a valid unwrapped destination should never open as a chromeless session popup
  if (LINK_SHIM_HOSTS.has(host)) {
    return {
      decision: openExternalInBrowser ? 'external' : 'in-app-popup',
      resolvedUrl: candidate
    };
  }

  const ownSite = ownSiteUrl ? siteOf(ownSiteUrl) : '';
  const platformSuffixes = ownSite
    ? [...PLATFORMS[platform].allowedPopupHostSuffixes, ownSite]
    : PLATFORMS[platform].allowedPopupHostSuffixes;

  if (
    matchesAnySuffix(host, platformSuffixes) ||
    matchesAnySuffix(host, SHARED_OAUTH_HOST_SUFFIXES)
  ) {
    return { decision: 'in-app-popup', resolvedUrl: candidate };
  }

  return {
    decision: openExternalInBrowser ? 'external' : 'in-app-popup',
    resolvedUrl: candidate
  };
}

export function classifyPopupNavigation(
  platform: PlatformId,
  targetUrl: string,
  openExternalInBrowser = true
): PopupNavigationDecision {
  return resolvePopupNavigation(platform, targetUrl, openExternalInBrowser).decision;
}

function matchesAnySuffix(hostname: string, suffixes: string[]): boolean {
  return suffixes.some((suffix) => {
    const clean = suffix.toLowerCase();
    return hostname === clean || hostname.endsWith(`.${clean}`);
  });
}

export function shouldGrantPermission(permission: string): boolean {
  return GRANTED_PERMISSIONS.has(permission);
}
