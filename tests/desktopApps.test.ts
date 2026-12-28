import { describe, expect, it } from 'vitest';
import type { AppWindow } from '../src/main/services/appHost';
import { desktopAppByVariant, pickMainWindow } from '../src/main/services/desktopApps';
import {
  accountKind,
  accountUsingApp,
  DESKTOP_APPS,
  desktopAppOf,
  isSyncedAccount,
  PLATFORM_ORDER,
  PLATFORMS,
  resolveAccountStartUrl
} from '../src/shared/platforms';
import type { SocialAccount } from '../src/shared/types';

const win = (patch: Partial<AppWindow>): AppWindow => ({
  hwnd: 1,
  pid: 1,
  className: 'Qt663QWindowIcon',
  title: 'LINE',
  width: 928,
  height: 613,
  visible: true,
  style: 0,
  ...patch
});

describe('which accounts run in a real app', () => {
  it('opens Zalo, WhatsApp, Telegram and LINE as apps, and the rest as pages', () => {
    const asApp = PLATFORM_ORDER.filter(
      (platform) =>
        accountKind({ platform, variantId: PLATFORMS[platform].variants[0].id }) !== 'web'
    );
    expect(asApp).toEqual(['zalo', 'telegram', 'whatsapp', 'line']);
  });

  it('knows how to run every listed app', () => {
    for (const info of Object.values(DESKTOP_APPS)) {
      expect(desktopAppByVariant(info.variantId)).toMatchObject(info);
      expect(PLATFORMS[info.platform].variants.map((v) => v.id)).toContain(info.variantId);
    }
  });

  it('never opens the address of an app as a page', () => {
    expect(resolveAccountStartUrl('whatsapp', 'wa-web')).toBe('https://web.whatsapp.com/');
    expect(desktopAppOf({ platform: 'telegram', variantId: 'wa-app' })).toBeNull();
    expect(accountKind({ platform: 'whatsapp', variantId: 'wa-web' })).toBe('web');
  });

  it('keeps app accounts off the Network Drive, but not Zalo PC', () => {
    expect(isSyncedAccount({ platform: 'zalo', variantId: 'zalo-native' })).toBe(true);
    expect(isSyncedAccount({ platform: 'whatsapp', variantId: 'wa-web' })).toBe(true);
    expect(isSyncedAccount({ platform: 'whatsapp', variantId: 'wa-app' })).toBe(false);
  });

  it('allows one WhatsApp and LINE account per PC, and any number for Telegram', () => {
    const accounts = [
      { id: 'a', platform: 'whatsapp', variantId: 'wa-app' },
      { id: 'b', platform: 'telegram', variantId: 'tg-app' }
    ] as SocialAccount[];
    expect(accountUsingApp(accounts, 'wa-app')?.id).toBe('a');
    expect(accountUsingApp(accounts, 'wa-app', 'a')).toBeUndefined();
    expect(accountUsingApp(accounts, 'wa-web')).toBeUndefined();
    expect(accountUsingApp(accounts, 'tg-app')).toBeUndefined();
  });
});

describe('finding the window of an app', () => {
  const qt = desktopAppByVariant('line-app')!.windowClass;

  it('takes the main window, not its shadows, helpers or pop-ups', () => {
    const windows = [
      win({ hwnd: 2, className: 'shadow_side_2670000920592_3', width: 928, height: 700 }),
      win({ hwnd: 3, className: 'Qt663TrayIconMessageWindowClass', visible: false, width: 1440 }),
      win({ hwnd: 4, width: 300, height: 120 }),
      win({ hwnd: 5, width: 400, height: 640 }),
      win({ hwnd: 6 })
    ];
    expect(pickMainWindow(windows, qt)?.hwnd).toBe(6);
  });

  it('ignores a window that is hidden or minimised', () => {
    expect(pickMainWindow([win({ visible: false }), win({ width: 160, height: 28 })], qt)).toBeNull();
  });

  it("matches a Telegram process only by its own account's folder", () => {
    const telegram = desktopAppByVariant('tg-app')!;
    const process = {
      imagePath: 'C:\\T\\Telegram.exe',
      commandLine: '"C:\\T\\Telegram.exe" -workdir D:\\Data\\_apps\\telegram_1'
    };
    expect(telegram.owns(process, 'd:\\data\\_apps\\telegram_1')).toBe(true);
    expect(telegram.owns(process, 'D:\\Data\\_apps\\telegram_2')).toBe(false);
    expect(telegram.owns({ ...process, commandLine: '"C:\\T\\Telegram.exe"' }, 'D:\\Data')).toBe(
      false
    );
  });
});
