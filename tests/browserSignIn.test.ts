import { describe, expect, it } from 'vitest';
import { isCookieOfSites, toCookieDetails } from '../src/main/services/browserSignIn';
import type { BrowserCookie } from '../src/main/services/signInBrowser';
import { browserSignInOf, isGoogleSignIn, siteOf } from '../src/shared/platforms';

const cookie = (patch: Partial<BrowserCookie>): BrowserCookie => ({
  name: 'auth_token',
  value: 'v',
  domain: '.x.com',
  path: '/',
  expires: 1_900_000_000,
  httpOnly: true,
  secure: true,
  session: false,
  sameSite: 'None',
  ...patch
});

describe('signing in through Chrome or Edge', () => {
  it("recognises Google's sign-in pages, and nothing that only looks like them", () => {
    expect(isGoogleSignIn('https://accounts.google.com/gsi/select?client_id=1&ux_mode=popup')).toBe(true);
    expect(isGoogleSignIn('https://accounts.google.com/o/oauth2/v2/auth?client_id=1')).toBe(true);
    expect(isGoogleSignIn('https://accounts.google.com.vn/ServiceLogin')).toBe(true);
    expect(isGoogleSignIn('https://accounts.google.com/Logout')).toBe(false);
    expect(isGoogleSignIn('https://accounts.google.evil/')).toBe(false);
    expect(isGoogleSignIn('https://x.com/?next=https://accounts.google.com/')).toBe(false);
    expect(isGoogleSignIn('https://appleid.apple.com/auth/authorize')).toBe(false);
    expect(isGoogleSignIn('about:blank')).toBe(false);
  });

  it('is offered for websites only, with the sites that make up the session', () => {
    expect(browserSignInOf({ platform: 'x', variantId: 'x-home' })?.sites).toEqual(['x.com', 'twitter.com']);
    expect(
      browserSignInOf({ platform: 'web', variantId: 'web-site', customUrl: 'https://banhang.shopee.vn/a' })
    ).toEqual({ sites: ['shopee.vn'] });
    expect(browserSignInOf({ platform: 'zalo', variantId: 'zalo-native' })).toBeNull();
    expect(browserSignInOf({ platform: 'whatsapp', variantId: 'wa-app' })).toBeNull();
    expect(browserSignInOf({ platform: 'web', variantId: 'web-site' })).toBeNull();
    expect(siteOf('https://login.shop.com.vn/x')).toBe('shop.com.vn');
  });

  it("takes the site's cookies and leaves everyone else's, Google's included", () => {
    const sites = ['x.com', 'twitter.com'];
    expect(['.x.com', 'x.com', 'api.x.com', '.twitter.com'].every((d) => isCookieOfSites(d, sites))).toBe(true);
    expect(['.google.com', 'accounts.google.com', 'netflix.com', 'x.com.evil.net'].some((d) => isCookieOfSites(d, sites))).toBe(false);
  });

  it('keeps every property of a cookie on the way', () => {
    expect(toCookieDetails(cookie({}))).toEqual({
      url: 'https://x.com/',
      name: 'auth_token',
      value: 'v',
      domain: '.x.com',
      path: '/',
      secure: true,
      httpOnly: true,
      expirationDate: 1_900_000_000,
      sameSite: 'no_restriction'
    });
    const hostOnly = toCookieDetails(
      cookie({ name: '__Host-s', domain: 'x.com', session: true, expires: -1, sameSite: undefined })
    );
    expect(hostOnly.domain).toBeUndefined();
    expect(hostOnly.expirationDate).toBeUndefined();
    expect(hostOnly.sameSite).toBe('unspecified');
  });
});
