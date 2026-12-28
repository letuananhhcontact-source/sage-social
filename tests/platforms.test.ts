import { describe, expect, it } from 'vitest';
import { classifyPopupNavigation, resolvePopupNavigation } from '../src/main/services/zaloGuard';
import {
  normalizeSiteUrl,
  PLATFORM_ORDER,
  PLATFORMS,
  platformsInUse,
  resolveAccountStartUrl
} from '../src/shared/platforms';
import { parseUnreadCountFromTitle } from '../src/shared/unreadParser';

describe('platform list', () => {
  it('lists every platform once, with a page to open', () => {
    expect([...PLATFORM_ORDER].sort()).toEqual(Object.keys(PLATFORMS).sort());
    for (const id of PLATFORM_ORDER.filter((p) => p !== 'web')) {
      expect(PLATFORMS[id].defaultUrl).toMatch(/^https:\/\//);
    }
  });

  it('keeps the sidebar order and leaves out unused platforms', () => {
    expect(platformsInUse([{ platform: 'x' }, { platform: 'zalo' }, { platform: 'x' }])).toEqual([
      'zalo',
      'x'
    ]);
  });
});

describe('custom websites', () => {
  it('accepts what people type and refuses what is not a web page', () => {
    expect(normalizeSiteUrl(' banhang.shopee.vn ')).toBe('https://banhang.shopee.vn/');
    expect(normalizeSiteUrl('http://shop.local/a?b=1')).toBe('http://shop.local/a?b=1');
    for (const bad of ['', 'shopee', 'shop ee.vn', 'file:///C:/a.html', 'javascript:alert(1)']) {
      expect(normalizeSiteUrl(bad)).toBeNull();
    }
    expect(normalizeSiteUrl('https://me:secret@shopee.vn/')).toBe('https://shopee.vn/');
  });

  it('opens the chosen address', () => {
    expect(resolveAccountStartUrl('web', 'web-site', 'https://a.vn/')).toBe('https://a.vn/');
  });

  it('keeps popups of the same site in the app and sends others to the browser', () => {
    const own = 'https://banhang.shop.com.vn/';
    const decide = (url: string): string => resolvePopupNavigation('web', url, true, own).decision;
    expect(decide('https://login.shop.com.vn/oauth')).toBe('in-app-popup');
    expect(decide('https://other.com.vn/')).toBe('external');
    expect(decide('https://accounts.google.com/o/oauth2/auth')).toBe('in-app-popup');
  });

  it('does not read a number in an arbitrary title as unread messages', () => {
    expect(parseUnreadCountFromTitle('web', 'Đơn hàng (12)')).toBe(0);
    expect(parseUnreadCountFromTitle('web', '(3) Kênh Người Bán')).toBe(3);
  });
});

describe('new platforms', () => {
  it('counts unread messages in their titles', () => {
    expect(parseUnreadCountFromTitle('whatsapp', '(4) WhatsApp')).toBe(4);
    expect(parseUnreadCountFromTitle('x', '(2) Home / X')).toBe(2);
    expect(parseUnreadCountFromTitle('discord', '(7) Discord | #general')).toBe(7);
  });

  it('routes their popups and unwraps Threads links', () => {
    expect(classifyPopupNavigation('line', 'https://account.line.biz/login')).toBe('in-app-popup');
    expect(classifyPopupNavigation('x', 'https://t.co/abc')).toBe('external');
    expect(
      resolvePopupNavigation('threads', 'https://l.threads.com/?u=https%3A%2F%2Fvnexpress.net%2F')
    ).toEqual({ decision: 'external', resolvedUrl: 'https://vnexpress.net/' });
  });
});
