import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { nativeBinaryPaths } from './rustNative';

export interface AppWindow {
  hwnd: number;
  pid: number;
  className: string;
  title: string;
  width: number;
  height: number;
  visible: boolean;
  style: number;
}

interface AppHostAddon {
  /** Every top-level window of these processes, front to back. */
  listAppWindows(pids: number[]): AppWindow[];
  /** The folder of an installed Microsoft Store app, or null. */
  findStoreApp(packageFamily: string): string | null;
  /** Hides a window and gives it back to its app, before the window that owns it closes. */
  releaseAppWindow(hwnd: number): boolean;
  isForegroundWindow(hwnd: number): boolean;
}

let cached: AppHostAddon | null | undefined;

/** The module built from `native/app-host`, or null where it cannot run. */
export function getAppHost(): AppHostAddon | null {
  if (cached !== undefined) return cached;
  cached = null;
  if (process.platform !== 'win32' || process.arch !== 'x64') return cached;
  const load = createRequire(path.resolve(process.cwd(), 'package.json'));
  for (const file of nativeBinaryPaths('sage_app_host.win32-x64-msvc.node')) {
    if (!fs.existsSync(file)) continue;
    try {
      const addon = load(file) as Partial<AppHostAddon>;
      if (typeof addon.listAppWindows === 'function') {
        cached = addon as AppHostAddon;
        break;
      }
    } catch (err) {
      console.error('[app-host] Could not load', file, err);
    }
  }
  return cached;
}
