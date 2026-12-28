import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export interface NativeEngineInfo {
  engine: string;
  version: string;
  arch: string;
  workerThreads: number;
  win32Native: boolean;
  vaultSyncNative: boolean;
}

export interface NativeIncrementalSyncStats {
  fileCount: number;
  totalBytes: number;
  copiedFiles: number;
  copiedBytes: number;
  elapsedMs: number;
}

export interface NativeCopyDirStats {
  fileCount: number;
  totalBytes: number;
  elapsedMs: number;
}

export interface NativeWin32Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface NativeFoundWindow {
  hwnd: number;
  pid: number;
  title: string;
  className: string;
}

export interface NativeProcessInfo {
  pid: number;
  parentPid: number;
  name: string;
  imagePath: string;
  commandLine: string;
}

export interface SageNativeAddon {
  getNativeEngineInfo(): NativeEngineInfo;

  // Multi-threaded Rust Network Vault sync engine
  syncDirIncrementalNative(
    srcDir: string,
    destDir: string,
    ignoredDirs: string[],
    pruneRemoved: boolean
  ): Promise<NativeIncrementalSyncStats>;
  copyDirTolerantNative(
    srcDir: string,
    destDir: string,
    ignoredDirs: string[]
  ): Promise<NativeCopyDirStats>;
  computeDirectorySizeNative(dirPath: string): Promise<number>;

  // Pure Rust Win32 Zalo PC window & process host engine
  listWin32ProcessesByName(exeName: string): NativeProcessInfo[];
  findChromeWindowByPids(
    candidatePids: number[],
    requireVisible: boolean,
    searchParentHwnd: number
  ): NativeFoundWindow | null;
  getWindowRect(hwnd: number): NativeWin32Rect | null;
  getWindowVisibleRect(hwnd: number): NativeWin32Rect | null;
  isWindowVisible(hwnd: number): boolean;
  isWindowAlive(hwnd: number): boolean;
  isWindowMaximized(hwnd: number): boolean;
  getWindowParent(hwnd: number): number;
  getWindowOwner(hwnd: number): number;
  getWindowTitle(hwnd: number): string;
  embedWindowAsChild(childHwnd: number, ownerHwnd: number): void;
  detachChildWindowToFloating(childHwnd: number): void;
  positionEmbeddedChild(
    hwnd: number,
    ownerHwnd: number,
    clientX: number,
    clientY: number,
    clientWidth: number,
    clientHeight: number,
    scaleFactor: number,
    show: boolean,
    activate: boolean,
    sizeChanged: boolean,
    forceRelayout: boolean
  ): void;
  hideNativeWindow(hwnd: number): void;
  focusNativeWindow(hwnd: number): void;
  requestGracefulWindowClose(hwnd: number): void;
}

const BINARY_NAME = 'sage_native.win32-x64-msvc.node';

let cachedAddon: SageNativeAddon | null | undefined;
let cachedLoadError: string | null = null;
let cachedLoadedPath: string | null = null;

/** Places a prebuilt native module can be in: packaged app, build output, or the repository. */
export function nativeBinaryPaths(binaryName: string): string[] {
  const candidates: string[] = [];
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;

  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'app.asar.unpacked', 'native', 'bin', binaryName));
    candidates.push(path.join(resourcesPath, 'native', 'bin', binaryName));
  }

  if (typeof __dirname === 'string' && __dirname.length > 0) {
    const unpackedDir = __dirname.includes('app.asar')
      ? __dirname.replace('app.asar', 'app.asar.unpacked')
      : __dirname;
    candidates.push(path.resolve(unpackedDir, '..', '..', 'native', 'bin', binaryName));
    candidates.push(path.resolve(unpackedDir, '..', '..', '..', 'native', 'bin', binaryName));
  }

  candidates.push(path.resolve(process.cwd(), 'native', 'bin', binaryName));

  return Array.from(new Set(candidates));
}

export function getRustNative(): SageNativeAddon | null {
  if (cachedAddon !== undefined) {
    return cachedAddon;
  }

  if (process.platform !== 'win32' || process.arch !== 'x64') {
    cachedAddon = null;
    cachedLoadError = `Unsupported platform/arch: ${process.platform}/${process.arch}`;
    return null;
  }

  const nativeRequire = createRequire(path.resolve(process.cwd(), 'package.json'));
  const candidates = nativeBinaryPaths(BINARY_NAME);
  let lastError = 'Binary not found in any candidate path';

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const loaded = nativeRequire(candidate) as SageNativeAddon;
      if (loaded && typeof loaded.getNativeEngineInfo === 'function') {
        cachedAddon = loaded;
        cachedLoadedPath = candidate;
        cachedLoadError = null;
        return cachedAddon;
      }
    } catch (err) {
      lastError = `${candidate}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  cachedAddon = null;
  cachedLoadError = lastError;
  return null;
}

export function isRustNativeLoaded(): boolean {
  return getRustNative() !== null;
}

export function getRustNativeDiagnostics(): {
  loaded: boolean;
  binaryPath: string | null;
  error: string | null;
  info: NativeEngineInfo | null;
} {
  const addon = getRustNative();
  return {
    loaded: addon !== null,
    binaryPath: cachedLoadedPath,
    error: cachedLoadError,
    info: addon ? addon.getNativeEngineInfo() : null
  };
}
