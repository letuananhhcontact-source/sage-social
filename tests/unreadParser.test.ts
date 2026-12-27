import { describe, expect, it } from 'vitest';
import { parseUnreadCountFromTitle } from '@shared/unreadParser';

describe('parseUnreadCountFromTitle', () => {
  it('parses standard parenthesized unread counts across all platforms', () => {
    expect(parseUnreadCountFromTitle('zalo', '(5) Zalo')).toBe(5);
    expect(parseUnreadCountFromTitle('facebook', '(12) Facebook')).toBe(12);
    expect(parseUnreadCountFromTitle('instagram', '(3) Instagram')).toBe(3);
    expect(parseUnreadCountFromTitle('linkedin', '(7) Feed | LinkedIn')).toBe(7);
    expect(parseUnreadCountFromTitle('telegram', '(24) Telegram')).toBe(24);
  });

  it('parses trailing, Vietnamese, and English unread patterns across platforms', () => {
    expect(parseUnreadCountFromTitle('zalo', 'Zalo (9)')).toBe(9);
    expect(parseUnreadCountFromTitle('telegram', 'Telegram (14)')).toBe(14);
    expect(parseUnreadCountFromTitle('zalo', '[5] Zalo')).toBe(5);
    expect(parseUnreadCountFromTitle('zalo', 'Zalo - 4 tin nhắn mới')).toBe(4);
    expect(parseUnreadCountFromTitle('zalo', 'Zalo - 3 new messages')).toBe(3);
    expect(parseUnreadCountFromTitle('telegram', '4 tin nhắn chưa đọc · Telegram')).toBe(4);
    expect(parseUnreadCountFromTitle('telegram', '8 unread messages · Telegram')).toBe(8);
    expect(parseUnreadCountFromTitle('instagram', 'Instagram • 2')).toBe(2);
    expect(parseUnreadCountFromTitle('instagram', 'Instagram • 4 unread')).toBe(4);
    expect(parseUnreadCountFromTitle('facebook', '2 new notifications | Facebook')).toBe(2);
  });

  it('ignores trailing years/large numbers and clamps leading extreme values', () => {
    expect(parseUnreadCountFromTitle('zalo', 'Zalo')).toBe(0);
    expect(parseUnreadCountFromTitle('facebook', 'Facebook')).toBe(0);
    expect(parseUnreadCountFromTitle('linkedin', 'Q4 Report (2025)')).toBe(0);
    expect(parseUnreadCountFromTitle('facebook', 'Annual Summary (100)')).toBe(0);
    expect(parseUnreadCountFromTitle('zalo', '(9999+) Zalo')).toBe(999);
  });
});
