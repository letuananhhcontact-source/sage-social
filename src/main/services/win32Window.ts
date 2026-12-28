import { getRustNative } from './rustNative';

export interface Win32Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface FoundNativeWindow {
  hwnd: number;
  pid: number;
  title: string;
  className: string;
}

export interface Win32ProcessInfo {
  pid: number;
  parentPid: number;
  name: string;
  imagePath: string;
  commandLine: string;
}

export interface EmbeddedChildFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  cropTopPx: number;
  sideInsetPx: number;
  cornerDia: number;
}

/**
 * Pure Rust Win32 in-process enumerator (~1ms, zero PowerShell spawns, zero koffi FFI)
 * returning PID, ParentPID, full executable path, and full UTF-16LE CommandLine for
 * every process matching `exeName` (e.g. `Zalo.exe`) on x64 Windows.
 */
export function listWin32ProcessesByName(exeName: string): Win32ProcessInfo[] {
  const native = getRustNative();
  if (!native) return [];
  return native.listWin32ProcessesByName(exeName);
}

export function readNativeWindowHandle(buf: Buffer): number {
  if (buf.length >= 8) {
    return Number(buf.readBigUInt64LE(0));
  }
  return buf.readUInt32LE(0);
}

export function findChromeWindowByPids(
  candidatePids: Set<number>,
  requireVisible = true,
  searchParentHwnd = 0
): FoundNativeWindow | null {
  const native = getRustNative();
  if (!native || candidatePids.size === 0) return null;
  return native.findChromeWindowByPids(
    Array.from(candidatePids),
    requireVisible,
    Number(searchParentHwnd || 0)
  );
}

/**
 * Computes the Win32 outer rect for an embedded Zalo PC window so its visible DWM
 * frame (`DWMWA_EXTENDED_FRAME_BOUNDS`) sits flush edge-to-edge inside Sage Social's
 * `.shell-stage` without clipping via `SetWindowRgn` (which causes solid black bars on
 * Windows 11 DirectComposition windows) and without overlapping Sage Social's top bar.
 */
export function computeEmbeddedChildFrame(
  clientX: number,
  clientY: number,
  clientWidth: number,
  clientHeight: number,
  scaleFactor: number,
  insets?: { left: number; top: number; right: number; bottom: number }
): EmbeddedChildFrame {
  const defaultInset = Math.round(6 * scaleFactor);
  const leftInset = insets ? insets.left : defaultInset;
  const topInset = insets ? insets.top : 0;
  const rightInset = insets ? insets.right : defaultInset;
  const bottomInset = insets ? insets.bottom : defaultInset;

  const x = Math.round(clientX) - leftInset;
  const y = Math.round(clientY) - topInset;
  const width = Math.round(clientWidth) + leftInset + rightInset;
  const height = Math.round(clientHeight) + topInset + bottomInset;
  const cornerDia = Math.round(36 * scaleFactor);
  return {
    x,
    y,
    width,
    height,
    cropTopPx: topInset,
    sideInsetPx: leftInset,
    cornerDia
  };
}

/**
 * Where an embedded window goes inside the stage. Zalo's login window keeps its own small size
 * whatever it is asked for, so it is centred instead of left in the top-left corner.
 */
export function placeInStage(
  stage: { x: number; y: number; width: number; height: number },
  fixedSize: { width: number; height: number } | null
): { x: number; y: number; width: number; height: number } {
  if (!fixedSize) return { ...stage };
  const width = Math.min(fixedSize.width, stage.width);
  const height = Math.min(fixedSize.height, stage.height);
  return {
    x: stage.x + Math.round((stage.width - width) / 2),
    y: stage.y + Math.round((stage.height - height) / 2),
    width,
    height
  };
}

export function getWindowVisibleRect(hwnd: number): Win32Rect | null {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return null;
  return native.getWindowVisibleRect(h);
}

export function isWindowVisible(hwnd: number): boolean {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return false;
  return native.isWindowVisible(h);
}

export function isWindowAlive(hwnd: number): boolean {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return false;
  return native.isWindowAlive(h);
}

export function isWindowMaximized(hwnd: number): boolean {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return false;
  return native.isWindowMaximized(h);
}

export function getWindowParent(hwnd: number): number {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return 0;
  return native.getWindowParent(h);
}

export function getWindowOwner(hwnd: number): number {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return 0;
  return native.getWindowOwner(h);
}

export function getWindowTitle(hwnd: number): string {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return '';
  return native.getWindowTitle(h);
}

export function getWindowRect(hwnd: number): Win32Rect | null {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return null;
  return native.getWindowRect(h);
}

/**
 * Embeds a real native Zalo PC window seamlessly INSIDE Sage Social's Liquid Glass stage
 * via native Rust `windows-sys` bindings while preserving:
 * - Zalo's original DWM-compatible `GWL_STYLE` (zero black borders, crisp Win11 rounded corners),
 * - `WS_EX_TOOLWINDOW` (no duplicate Taskbar button or Alt+Tab entry),
 * - `GWLP_HWNDPARENT` owner coupling (strict Z-order & minimize/restore lockstep), and
 * - 100% native Chromium keyboard & Vietnamese IME (UniKey/EVKey) input!
 */
export function embedWindowAsChild(childHwnd: number, ownerHwnd: number): void {
  const native = getRustNative();
  const ch = Number(childHwnd);
  const oh = Number(ownerHwnd);
  if (!native || !ch || !oh) return;
  native.embedWindowAsChild(ch, oh);
}

/**
 * Restores an embedded Zalo PC window back to a standalone floating desktop window
 * (used when the user clicks "Tách cửa sổ riêng").
 */
export function detachChildWindowToFloating(childHwnd: number): void {
  const native = getRustNative();
  const ch = Number(childHwnd);
  if (!native || !ch) return;
  native.detachChildWindowToFloating(ch);
}

/**
 * Positions an embedded owned Zalo window in screen physical pixels relative to
 * `ownerHwnd` in a single zero-overhead native Rust call, aligning its exact visible
 * `DWMWA_EXTENDED_FRAME_BOUNDS` flush inside Sage Social's `.shell-stage`.
 */
export function positionEmbeddedChild(
  hwnd: number,
  ownerHwnd: number,
  clientX: number,
  clientY: number,
  clientWidth: number,
  clientHeight: number,
  scaleFactor: number,
  show = true,
  activate = false,
  sizeChanged = true,
  forceRelayout = false
): void {
  const native = getRustNative();
  const h = Number(hwnd);
  const oh = Number(ownerHwnd);
  if (!native || !h || !oh || clientWidth <= 0 || clientHeight <= 0) return;
  native.positionEmbeddedChild(
    h,
    oh,
    Math.round(clientX),
    Math.round(clientY),
    Math.round(clientWidth),
    Math.round(clientHeight),
    scaleFactor,
    show,
    activate,
    sizeChanged,
    forceRelayout
  );
}

export function hideNativeWindow(hwnd: number): void {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return;
  native.hideNativeWindow(h);
}

export function focusNativeWindow(hwnd: number): void {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return;
  native.focusNativeWindow(h);
}

export function requestGracefulWindowClose(hwnd: number): void {
  const native = getRustNative();
  const h = Number(hwnd);
  if (!native || !h) return;
  native.requestGracefulWindowClose(h);
}
