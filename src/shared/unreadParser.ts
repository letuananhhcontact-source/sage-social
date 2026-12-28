import type { PlatformId } from './types';

/**
 * Extracts unread notification/message counts from web page titles
 * without injecting invasive DOM hooks into Zalo, Facebook, Instagram, LinkedIn, or Telegram.
 */
export function parseUnreadCountFromTitle(platform: PlatformId, title: string): number {
  if (!title) return 0;
  const trimmed = title.trim();

  // Common pattern across Facebook, Instagram, LinkedIn, Zalo, Telegram:
  // "(3) Facebook", "(12+) Zalo", "(5) Instagram", "(2) Feed | LinkedIn", "(4) Telegram"
  const leadingParens = trimmed.match(/^\(\s*(\d+)\+?\s*\)/);
  if (leadingParens) {
    return clampCount(Number.parseInt(leadingParens[1], 10));
  }

  // Leading bracketed count, e.g. "[5] Zalo"
  const leadingBrackets = trimmed.match(/^\[\s*(\d+)\+?\s*\]/);
  if (leadingBrackets) {
    return clampCount(Number.parseInt(leadingBrackets[1], 10));
  }

  // An arbitrary site may put any number in its title, so only the forms above count there.
  if (platform === 'web') return 0;

  // Trailing parenthesized count, e.g. "Zalo (7)", "Telegram (14)"
  // Restrict to 1..99 so document/report titles with years like "Q4 Report (2025)" are not misread as unread counts.
  const trailingParens = trimmed.match(/\(\s*(\d+)\+?\s*\)\s*$/);
  if (trailingParens) {
    const parsed = Number.parseInt(trailingParens[1], 10);
    if (parsed >= 1 && parsed <= 99) {
      return parsed;
    }
  }

  // Vietnamese unread count patterns across Zalo, Telegram, Facebook, etc.
  // e.g. "Zalo - 3 tin nhắn mới", "4 tin nhắn chưa đọc · Telegram"
  const viMatch = trimmed.match(/(\d+)\s+tin\s+nhắn/i);
  if (viMatch) {
    return clampCount(Number.parseInt(viMatch[1], 10));
  }

  // English unread / new message / notification patterns across all platforms
  // e.g. "8 unread messages · Telegram", "Instagram • 4 unread", "Zalo - 3 new messages"
  const unreadMatch = trimmed.match(/(\d+)\s+unread\b/i);
  if (unreadMatch) {
    return clampCount(Number.parseInt(unreadMatch[1], 10));
  }

  const newMsgMatch = trimmed.match(/(\d+)\s+new\s+(?:messages?|notifications?)\b/i);
  if (newMsgMatch) {
    return clampCount(Number.parseInt(newMsgMatch[1], 10));
  }

  if (platform === 'instagram' || platform === 'facebook') {
    // e.g. "Instagram • 4" or "Facebook • 2"
    const dotMatch = trimmed.match(/[•·]\s*(\d+)\s*$/);
    if (dotMatch) {
      return clampCount(Number.parseInt(dotMatch[1], 10));
    }
  }

  return 0;
}

function clampCount(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.min(value, 999);
}
