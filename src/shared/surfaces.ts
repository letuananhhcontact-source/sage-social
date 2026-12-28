import type { PlatformId, ResolvedTheme } from './types';

/**
 * Colour along the top edge of each app, in its own light and dark appearance. The window frame
 * uses it until (or unless) the real colour can be read from the page.
 */
export const PLATFORM_SURFACES: Record<PlatformId, Record<ResolvedTheme, string>> = {
  zalo: { light: '#f6f7f9', dark: '#1d2025' },
  facebook: { light: '#ffffff', dark: '#252728' },
  instagram: { light: '#ffffff', dark: '#0c1014' },
  linkedin: { light: '#ffffff', dark: '#1b1f23' },
  telegram: { light: '#ffffff', dark: '#212121' },
  whatsapp: { light: '#f7f5f3', dark: '#1d1f1f' },
  line: { light: '#ffffff', dark: '#1c1c1e' },
  x: { light: '#ffffff', dark: '#000000' },
  tiktok: { light: '#ffffff', dark: '#121212' },
  threads: { light: '#fafafa', dark: '#0a0a0a' },
  discord: { light: '#f3f3f4', dark: '#121214' },
  web: { light: '#ffffff', dark: '#1c1c1e' }
};

/** Parses `rgb()/rgba()` or `#rrggbb`. Returns null for anything transparent or unknown. */
export function parseCssColor(value: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const parts = /^rgba?\(([^)]+)\)$/i.exec(value.trim());
  if (!parts) return null;
  const nums = parts[1].split(/[\s,/]+/).map(Number);
  if (nums.length < 3 || nums.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
  if (nums.length > 3 && nums[3] < 0.9) return null;
  return [nums[0], nums[1], nums[2]];
}

export function toHexColor([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

/**
 * Turns the colours read from a page into what the frame needs. A saturated bar (a brand colour,
 * a banner) is not used as a frame colour: the frame would shout, and its text could be unreadable.
 */
export function describeSurface(
  topColor: string,
  pageColor: string
): { surfaceColor?: string; surfaceTheme?: ResolvedTheme } {
  const page = parseCssColor(pageColor) || parseCssColor(topColor);
  if (!page) return {};
  const surfaceTheme: ResolvedTheme = relativeLuminance(page) > 0.35 ? 'light' : 'dark';
  const top = parseCssColor(topColor) || page;
  const calm = [top, page].find((c) => {
    const isNeutral = Math.max(...c) - Math.min(...c) <= 28;
    return isNeutral && (relativeLuminance(c) > 0.35 ? 'light' : 'dark') === surfaceTheme;
  });
  return { surfaceTheme, surfaceColor: calm ? toHexColor(calm) : undefined };
}
