import type { VaultStatusSummary } from '@shared/types';

export type Tone = 'ok' | 'busy' | 'warn' | 'idle';

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit <= 1 || value >= 100 ? 0 : 1;
  return `${value.toFixed(digits).replace('.', ',')} ${units[unit]}`;
}

export function formatTime(iso?: string): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${time}, ${date.toLocaleDateString('vi-VN', { day: 'numeric', month: 'numeric' })}`;
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
}

/** One short description of where data goes and whether that works, shared by every screen. */
export function describeStorage(status: VaultStatusSummary): {
  title: string;
  detail: string;
  tone: Tone;
} {
  if (!status.enabled) {
    return { title: 'Lưu trên máy này', detail: 'Ổ Network đang tắt', tone: 'idle' };
  }
  const title = 'Ổ Network';
  if (!status.configured) return { title, detail: 'Chưa chọn thư mục', tone: 'warn' };
  if (status.link?.state === 'offline' || status.state === 'offline') {
    return { title, detail: 'Mất kết nối', tone: 'warn' };
  }
  if (status.link?.state === 'unstable') {
    return { title, detail: 'Mạng chập chờn', tone: 'warn' };
  }
  if (status.state === 'syncing') return { title, detail: 'Đang đồng bộ', tone: 'busy' };
  if (status.state === 'error' || status.state === 'conflict') {
    return { title, detail: 'Có tài khoản chưa đồng bộ', tone: 'warn' };
  }
  const last = formatTime(status.lastGlobalSyncAt);
  return { title, detail: last ? `Đã đồng bộ lúc ${last}` : 'Đã kết nối', tone: 'ok' };
}

export function errorText(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback;
  // Electron wraps what the main process says in a technical sentence of its own.
  return err.message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, '');
}
