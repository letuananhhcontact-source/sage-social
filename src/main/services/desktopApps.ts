import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DESKTOP_APPS, type DesktopAppInfo } from '@shared/platforms';
import { getAppHost, type AppWindow } from './appHost';
import { listWin32ProcessesByName, type Win32ProcessInfo } from './win32Window';

/** How to find, open and close one Windows app. `home` is this account's own folder for it. */
export interface DesktopApp extends DesktopAppInfo {
  exeName: string;
  windowClass: RegExp;
  /** What `open` needs, or null when the app is not installed. */
  locate: () => Promise<string | null>;
  /** Starts the app; when it already runs, this brings its window back. */
  open: (target: string, home: string) => void;
  /** Only for apps whose process belongs to a single account: ends it, saving its data. */
  quit?: (target: string, home: string) => void;
  owns: (process: Pick<Win32ProcessInfo, 'imagePath' | 'commandLine'>, home: string) => boolean;
}

const WHATSAPP_PACKAGE = '5319275A.WhatsAppDesktop_cv1g1gvanyjgm';

async function firstExisting(candidates: string[]): Promise<string | null> {
  for (const file of candidates) {
    if (!path.isAbsolute(file)) continue;
    const found = await fs.access(file).then(
      () => true,
      () => false
    );
    if (found) return file;
  }
  return null;
}

function start(file: string, args: string[]): void {
  const child = spawn(file, args, {
    cwd: path.isAbsolute(file) ? path.dirname(file) : undefined,
    stdio: 'ignore',
    // The app is the user's own: it must outlive this process, not end with it.
    detached: true
  });
  child.on('error', (err) => console.error('[desktop-app] Could not start', file, err));
  child.unref();
}

const WINDOWS_APPS: DesktopApp[] = [
  {
    ...DESKTOP_APPS['wa-app'],
    exeName: 'WhatsApp.Root.exe',
    windowClass: /^WinUIDesktopWin32WindowClass$/,
    locate: async () =>
      getAppHost()?.findStoreApp(WHATSAPP_PACKAGE) ? `${WHATSAPP_PACKAGE}!App` : null,
    open: (appId) => start('explorer.exe', [`shell:AppsFolder\\${appId}`]),
    owns: () => true
  },
  {
    ...DESKTOP_APPS['tg-app'],
    exeName: 'Telegram.exe',
    windowClass: /^Qt\w*QWindow/,
    locate: () =>
      firstExisting([
        path.join(process.env.APPDATA || '', 'Telegram Desktop', 'Telegram.exe'),
        path.join(process.env.ProgramFiles || '', 'Telegram Desktop', 'Telegram.exe'),
        // A copy kept anywhere else is found while it runs.
        ...listWin32ProcessesByName('Telegram.exe').map((p) => p.imagePath)
      ]),
    // Telegram treats every working folder as a separate installation with its own sign-in.
    open: (exe, home) => start(exe, ['-workdir', home]),
    quit: (exe, home) => start(exe, ['-workdir', home, '-quit']),
    owns: (process, home) => process.commandLine.toLowerCase().includes(home.toLowerCase())
  },
  {
    ...DESKTOP_APPS['line-app'],
    exeName: 'LINE.exe',
    windowClass: /^Qt\w*QWindow/,
    locate: () =>
      firstExisting([path.join(process.env.LOCALAPPDATA || '', 'LINE', 'bin', 'LineLauncher.exe')]),
    open: (exe) => start(exe, []),
    owns: (process) => /\\LINE\\bin\\/i.test(process.imagePath)
  }
];

export function desktopAppByVariant(variantId: string): DesktopApp | undefined {
  return WINDOWS_APPS.find((app) => app.variantId === variantId);
}

/** Which apps are installed, by variant. */
export async function detectDesktopApps(): Promise<Record<string, boolean>> {
  const found = await Promise.all(
    WINDOWS_APPS.map(async (app) => [app.variantId, Boolean(await app.locate())] as const)
  );
  return Object.fromEntries(found);
}

export function appProcessIds(app: DesktopApp, home: string): number[] {
  return listWin32ProcessesByName(app.exeName)
    .filter((process) => app.owns(process, home))
    .map((process) => process.pid);
}

/**
 * The window people use: the largest one that is on show. Apps also own hidden helper windows,
 * shadows and small pop-ups, and a minimised window shrinks to a stub that is not usable as it is.
 */
export function pickMainWindow(windows: AppWindow[], windowClass: RegExp): AppWindow | null {
  const usable = windows.filter(
    (w) => w.visible && windowClass.test(w.className) && w.width >= 250 && w.height >= 300
  );
  usable.sort((a, b) => b.width * b.height - a.width * a.height);
  return usable[0] ?? null;
}
