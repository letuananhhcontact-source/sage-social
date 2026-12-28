import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ResolvedTheme } from '@shared/types';

const execFileAsync = promisify(execFile);
const WINDOWS_THEME_CACHE_MS = 15_000;

let windowsTheme: { value: ResolvedTheme; readAt: number } | null = null;

/** Windows' own app theme. Electron's `nativeTheme` reports this app's override instead. */
async function readWindowsAppTheme(): Promise<ResolvedTheme> {
  if (windowsTheme && Date.now() - windowsTheme.readAt < WINDOWS_THEME_CACHE_MS) {
    return windowsTheme.value;
  }
  let value: ResolvedTheme = 'light';
  try {
    const { stdout } = await execFileAsync(
      'reg.exe',
      [
        'query',
        'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize',
        '/v',
        'AppsUseLightTheme'
      ],
      { timeout: 3_000, windowsHide: true }
    );
    if (/0x0\s*$/m.test(stdout)) value = 'dark';
  } catch {
    // Older Windows builds have no such value and are always light.
  }
  windowsTheme = { value, readAt: Date.now() };
  return value;
}

/**
 * The appearance chosen inside Zalo PC. Zalo keeps it in its profile and offers no way to set it
 * from outside, so the app only reads it, to match its own frame.
 */
export async function readZaloTheme(profileHome: string): Promise<ResolvedTheme> {
  try {
    const raw = await fs.readFile(
      path.join(profileHome, 'AppData', 'Roaming', 'ZaloData', 'config.json'),
      'utf8'
    );
    const chosen = (JSON.parse(raw) as { app_theme?: { theme?: string; theme_setting?: number } })
      .app_theme;
    if (chosen?.theme_setting === 2) return await readWindowsAppTheme();
    return chosen?.theme === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}
