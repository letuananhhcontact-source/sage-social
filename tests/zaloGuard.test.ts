import { describe, expect, it } from 'vitest';
import { sanitizeFileName } from '../src/main/services/sessionManager';
import {
  classifyPopupNavigation,
  createAccountFingerprint,
  isCallPopupUrl,
  isSafeExternalUrl,
  resolvePopupNavigation,
  sanitizeRequestHeaders,
  shouldGrantPermission,
  unwrapLinkShimUrl
} from '../src/main/services/zaloGuard';

describe('zaloGuard', () => {
  it('generates clean Chrome desktop fingerprint with zero Electron tokens', () => {
    const fp = createAccountFingerprint('134.0.6998.179');
    expect(fp.userAgent).toContain('Chrome/134.0.0.0');
    expect(fp.userAgent).not.toMatch(/electron/i);
    expect(fp.secChUa).toContain('"Google Chrome";v="134"');
    expect(fp.secChUa).not.toMatch(/electron/i);
  });

  it('rewrites User-Agent and Sec-CH-UA headers consistently without dropping cookies', () => {
    const fp = createAccountFingerprint('134.0.6998.179');
    const result = sanitizeRequestHeaders(
      {
        'user-agent': 'Mozilla/5.0 Electron/35.6.0 SageSocial/1.0',
        'sec-ch-ua': '"Electron";v="35"',
        Cookie: 'zpw_sek=abc123'
      },
      fp
    );

    expect(result['User-Agent']).toBe(fp.userAgent);
    expect(result['Sec-CH-UA']).toBe(fp.secChUa);
    expect(result['Cookie']).toBe('zpw_sek=abc123');
    expect(result['user-agent']).toBeUndefined();
  });

  it('skips Sec-CH-UA injection on CORS preflight OPTIONS requests', () => {
    const fp = createAccountFingerprint('134.0.6998.179');
    const result = sanitizeRequestHeaders(
      {
        'user-agent': 'Mozilla/5.0 Electron/35.6.0',
        Origin: 'https://www.facebook.com'
      },
      fp,
      'OPTIONS'
    );

    expect(result['User-Agent']).toBe(fp.userAgent);
    expect(result['Sec-CH-UA']).toBeUndefined();
    expect(result['Sec-CH-UA-Mobile']).toBeUndefined();
    expect(result['Sec-CH-UA-Platform']).toBeUndefined();
    expect(result['Origin']).toBe('https://www.facebook.com');
  });

  it('routes platform/OAuth/call popups in-app and external links to system browser', () => {
    expect(classifyPopupNavigation('zalo', 'https://call.zalo.me/room/123')).toBe('in-app-popup');
    expect(classifyPopupNavigation('facebook', 'https://www.messenger.com/call/1')).toBe('in-app-popup');
    expect(classifyPopupNavigation('facebook', 'https://m.me/sagesocial')).toBe('in-app-popup');
    expect(classifyPopupNavigation('facebook', 'https://www.facebook.com/groupcall/ROOM:abc')).toBe('in-app-popup');
    expect(classifyPopupNavigation('facebook', 'https://fb.watch/xyz123/')).toBe('in-app-popup');
    expect(classifyPopupNavigation('facebook', 'https://www.instagram.com/accounts/login/')).toBe('in-app-popup');
    expect(classifyPopupNavigation('telegram', 'https://telegram.me/channel')).toBe('in-app-popup');
    expect(classifyPopupNavigation('telegram', 'https://telesco.pe/video/123')).toBe('in-app-popup');
    expect(classifyPopupNavigation('linkedin', 'https://accounts.google.com/o/oauth2/auth')).toBe('in-app-popup');
    expect(classifyPopupNavigation('instagram', 'about:blank')).toBe('in-app-popup');
    expect(classifyPopupNavigation('zalo', 'https://vnexpress.net/news')).toBe('external');
    expect(classifyPopupNavigation('telegram', 'javascript:alert(1)')).toBe('deny');
  });

  it('unwraps Meta link-shim URLs and routes external destinations out of chromeless popups', () => {
    const fbShim =
      'https://l.facebook.com/l.php?u=https%3A%2F%2Fvnexpress.net%2Fnews%3Fid%3D1&h=AT0abc';
    expect(unwrapLinkShimUrl(fbShim)).toEqual({
      unwrapped: true,
      targetUrl: 'https://vnexpress.net/news?id=1'
    });
    expect(resolvePopupNavigation('facebook', fbShim)).toEqual({
      decision: 'external',
      resolvedUrl: 'https://vnexpress.net/news?id=1'
    });

    const igShim = 'https://l.instagram.com/?u=https%3A%2F%2Fexample.org%2Fshop';
    expect(resolvePopupNavigation('instagram', igShim)).toEqual({
      decision: 'external',
      resolvedUrl: 'https://example.org/shop'
    });

    const msgrShim = 'https://l.messenger.com/l.php?u=https%3A%2F%2Fdocs.example.com%2Fpdf';
    expect(resolvePopupNavigation('facebook', msgrShim)).toEqual({
      decision: 'external',
      resolvedUrl: 'https://docs.example.com/pdf'
    });

    const badShim = 'https://l.facebook.com/l.php?u=javascript%3Aalert(1)';
    expect(resolvePopupNavigation('facebook', badShim)).toEqual({
      decision: 'deny',
      resolvedUrl: ''
    });

    const internalShim =
      'https://lm.facebook.com/l.php?u=https%3A%2F%2Fwww.facebook.com%2Fwatch%2F123';
    expect(resolvePopupNavigation('facebook', internalShim)).toEqual({
      decision: 'in-app-popup',
      resolvedUrl: 'https://www.facebook.com/watch/123'
    });
  });

  it('detects call popup URLs and validates safe external URL schemes', () => {
    expect(isCallPopupUrl('https://call.zalo.me/room/123')).toBe(true);
    expect(isCallPopupUrl('https://www.facebook.com/groupcall/ROOM:abc')).toBe(true);
    expect(isCallPopupUrl('https://www.messenger.com/video_call/99')).toBe(true);
    expect(isCallPopupUrl('https://www.messenger.com/audio_call/99')).toBe(true);
    expect(isCallPopupUrl('https://www.instagram.com/calls/room-1')).toBe(true);
    expect(isCallPopupUrl('https://www.facebook.com/feed')).toBe(false);

    expect(isSafeExternalUrl('https://example.com')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(true);
    expect(isSafeExternalUrl('mailto:test@example.com')).toBe(true);
    expect(isSafeExternalUrl('tel:+84901234567')).toBe(true);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('file:///C:/Windows/win.ini')).toBe(false);
    expect(isSafeExternalUrl('data:text/html,hi')).toBe(false);
  });

  it('hardens download filenames against traversal, trailing dots, and Windows reserved names', () => {
    expect(sanitizeFileName('.')).toBe('download');
    expect(sanitizeFileName('..')).toBe('download');
    expect(sanitizeFileName('CON')).toBe('_CON');
    expect(sanitizeFileName('nul.txt')).toBe('_nul.txt');
    expect(sanitizeFileName('COM1.pdf')).toBe('_COM1.pdf');
    expect(sanitizeFileName('lpt9.docx')).toBe('_lpt9.docx');
    expect(sanitizeFileName('report:2026?.pdf.  ')).toBe('report_2026_.pdf');
    expect(sanitizeFileName('...txt')).toBe('download.txt');
    expect(sanitizeFileName('hop-dong-2026.pdf')).toBe('hop-dong-2026.pdf');
  });

  it('grants persistent-storage, media, calls, notifications, clipboard, and display-capture permissions', () => {
    expect(shouldGrantPermission('persistent-storage')).toBe(true);
    expect(shouldGrantPermission('media')).toBe(true);
    expect(shouldGrantPermission('microphone')).toBe(true);
    expect(shouldGrantPermission('camera')).toBe(true);
    expect(shouldGrantPermission('speaker-selection')).toBe(true);
    expect(shouldGrantPermission('display-capture')).toBe(true);
    expect(shouldGrantPermission('notifications')).toBe(true);
    expect(shouldGrantPermission('clipboard-write')).toBe(true);
    expect(shouldGrantPermission('clipboard-sanitized-write')).toBe(true);
    expect(shouldGrantPermission('fullscreen')).toBe(true);
    expect(shouldGrantPermission('screen-wake-lock')).toBe(true);
    expect(shouldGrantPermission('storage-access')).toBe(true);
    expect(shouldGrantPermission('unknown-unsafe-perm')).toBe(false);
  });
});
