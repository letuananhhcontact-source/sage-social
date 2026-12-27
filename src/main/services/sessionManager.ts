import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  desktopCapturer,
  session as electronSession,
  type Cookie,
  type CookiesSetDetails,
  type Session
} from 'electron';
import type {
  AccountProxyConfig,
  ScreenPickerRequest,
  ScreenSourceItem,
  SocialAccount
} from '@shared/types';
import { AppStore } from './appStore';
import {
  NetworkVaultService,
  type HydrateResult,
  type PortableCookieRecord
} from './networkVault';
import { sanitizeRequestHeaders, shouldGrantPermission } from './zaloGuard';

export type ScreenPickerResolver = (
  request: ScreenPickerRequest
) => Promise<{ sourceId: string; withAudio: boolean } | null>;

export interface SessionInitResult {
  session: Session;
  hydrateResult: HydrateResult;
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly ensuringSessions = new Map<string, Promise<SessionInitResult>>();
  private readonly configuredSessions = new WeakSet<Session>();
  private readonly store: AppStore;
  private readonly vault: NetworkVaultService;
  private screenPickerHandler: ScreenPickerResolver | null = null;
  private onDownloadSaved?: (info: {
    accountId: string;
    fileName: string;
    savePath: string;
    isNetwork: boolean;
  }) => void;
  private onDownloadFailed?: (info: {
    accountId: string;
    fileName: string;
    reason: string;
  }) => void;
  private onNetworkError?: (reason: string) => void;

  constructor(store: AppStore, vault: NetworkVaultService) {
    this.store = store;
    this.vault = vault;
  }

  setScreenPickerHandler(handler: ScreenPickerResolver): void {
    this.screenPickerHandler = handler;
  }

  setNetworkErrorListener(listener: (reason: string) => void): void {
    this.onNetworkError = listener;
  }

  setDownloadSavedListener(
    listener: (info: {
      accountId: string;
      fileName: string;
      savePath: string;
      isNetwork: boolean;
    }) => void
  ): void {
    this.onDownloadSaved = listener;
  }

  setDownloadFailedListener(
    listener: (info: {
      accountId: string;
      fileName: string;
      reason: string;
    }) => void
  ): void {
    this.onDownloadFailed = listener;
  }

  getExistingSession(accountId: string): Session | undefined {
    return this.sessions.get(accountId);
  }

  async ensureSession(account: SocialAccount): Promise<SessionInitResult> {
    const existing = this.sessions.get(account.id);
    if (existing) {
      return {
        session: existing,
        hydrateResult: {
          hydrated: false,
          source: 'local',
          revision: account.vaultRevision,
          portableCookies: []
        }
      };
    }

    const inflight = this.ensuringSessions.get(account.id);
    if (inflight) {
      return inflight;
    }

    const task = this.ensureSessionInternal(account).finally(() => {
      this.ensuringSessions.delete(account.id);
    });
    this.ensuringSessions.set(account.id, task);
    return task;
  }

  private async ensureSessionInternal(account: SocialAccount): Promise<SessionInitResult> {
    // 1. Hydrate local profile from Network Drive Vault BEFORE Electron opens LevelDB/SQLite
    const hydrateResult = await this.vault.hydrateLocalProfile(account);

    // 2. Open isolated persistent Chromium session directly on the dedicated local profile folder
    const localProfileDir = this.vault.getLocalProfileDir(account.id);
    await fs.mkdir(localProfileDir, { recursive: true });
    const ses = electronSession.fromPath(localProfileDir, { cache: true });
    this.sessions.set(account.id, ses);

    if (!this.configuredSessions.has(ses)) {
      this.configuredSessions.add(ses);
      this.configureSession(account, ses);
    }

    // 3. Apply per-account proxy if configured
    await this.applyProxy(account.id, account.proxy);

    // 4. If hydrated from another PC / fresh runtime and DPAPI cookies couldn't decrypt,
    //    re-inject portable encrypted cookies seamlessly so Zalo stays logged in!
    if (hydrateResult.portableCookies.length > 0) {
      await this.restorePortableCookiesIfNeeded(ses, hydrateResult.portableCookies);
    }

    return { session: ses, hydrateResult };
  }

  private configureSession(account: SocialAccount, ses: Session): void {
    // Pin clean Chrome desktop User-Agent (stripped of Electron tokens)
    ses.setUserAgent(account.fingerprint.userAgent);

    // Keep Sec-CH-UA headers completely consistent with the pinned fingerprint
    // (skipping Sec-CH-UA* injection on CORS preflight OPTIONS requests)
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      const latestAccount = this.store.getAccountById(account.id) || account;
      const sanitized = sanitizeRequestHeaders(
        details.requestHeaders,
        latestAccount.fingerprint,
        details.method
      );
      callback({ requestHeaders: sanitized });
    });

    // Grant permissions required by Zalo, Facebook, Instagram, LinkedIn, Telegram
    // (including persistent-storage so Chromium NEVER evicts Zalo's IndexedDB chat history)
    ses.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(shouldGrantPermission(permission));
    });

    ses.setPermissionCheckHandler((_webContents, permission) => {
      return shouldGrantPermission(permission);
    });

    // Enable native screen sharing for Zalo, Messenger, and Telegram calls
    ses.setDisplayMediaRequestHandler(async (_request, callback) => {
      let callbackInvoked = false;
      const safeCallback = (streams: Electron.Streams): void => {
        if (callbackInvoked) return;
        callbackInvoked = true;
        callback(streams);
      };

      try {
        const sources = await desktopCapturer.getSources({
          types: ['screen', 'window'],
          thumbnailSize: { width: 320, height: 180 },
          fetchWindowIcons: true
        });

        if (sources.length === 0) {
          safeCallback({});
          return;
        }

        if (!this.screenPickerHandler) {
          safeCallback({ video: sources[0], audio: 'loopback' });
          return;
        }

        const latestAccount = this.store.getAccountById(account.id) || account;
        const items: ScreenSourceItem[] = sources.map((s) => ({
          id: s.id,
          name: s.name,
          thumbnailDataUrl: s.thumbnail.toDataURL(),
          appIconDataUrl: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : undefined,
          kind: s.id.startsWith('screen:') ? 'screen' : 'window'
        }));

        const chosen = await this.screenPickerHandler({
          requestId: `screen_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          accountId: account.id,
          accountName: latestAccount.name,
          sources: items
        });

        if (!chosen) {
          safeCallback({});
          return;
        }

        const matched = sources.find((s) => s.id === chosen.sourceId);
        if (!matched) {
          safeCallback({});
          return;
        }

        safeCallback({
          video: matched,
          ...(chosen.withAudio ? { audio: 'loopback' as const } : {})
        });
      } catch {
        safeCallback({});
      }
    });

    // Route downloaded chat files / images / videos to the Network Drive Vault ONLY when
    // Network Vault is explicitly enabled and saveDownloadsToNetwork is turned on.
    // In local C:/D: storage mode (default), Chromium handles standard downloads normally.
    ses.on('will-download', (_event, item) => {
      const latestAccount = this.store.getAccountById(account.id) || account;
      const settings = this.store.getSettings();
      if (!settings.networkVaultEnabled || !settings.saveDownloadsToNetwork || !this.vault.getNetworkRoot()) {
        return;
      }

      const rawName = sanitizeFileName(item.getFilename() || `download-${Date.now()}`);
      const saveTarget = this.computeSyncDownloadPath(latestAccount, rawName);

      if (!saveTarget) {
        item.cancel();
        void this.vault.isReachable(1200).then((access) => {
          if (!access.reachable || !access.writable) {
            this.onNetworkError?.('Mất kết nối ổ đĩa Network — không thể lưu tệp tải xuống');
          } else {
            this.onDownloadFailed?.({
              accountId: latestAccount.id,
              fileName: rawName,
              reason: 'Thư mục Vault trên ổ đĩa Network chưa sẵn sàng'
            });
          }
        });
        return;
      }

      try {
        fsSync.mkdirSync(path.dirname(saveTarget.fullPath), { recursive: true });
        const uniquePath = deduplicateFilePathSync(saveTarget.fullPath);
        item.setSavePath(uniquePath);

        item.once('done', (_e, state) => {
          if (state === 'completed') {
            this.onDownloadSaved?.({
              accountId: latestAccount.id,
              fileName: path.basename(uniquePath),
              savePath: uniquePath,
              isNetwork: saveTarget.isNetwork
            });
          } else if (state === 'interrupted') {
            void this.vault.isReachable(1200).then((access) => {
              if (!access.reachable || !access.writable) {
                this.onNetworkError?.('Gián đoạn lưu tệp trên ổ đĩa Network');
              } else {
                this.onDownloadFailed?.({
                  accountId: latestAccount.id,
                  fileName: path.basename(uniquePath),
                  reason: `Tải xuống "${path.basename(uniquePath)}" bị gián đoạn từ máy chủ`
                });
              }
            });
          }
        });
      } catch {
        item.cancel();
        void this.vault.isReachable(1200).then((access) => {
          if (!access.reachable || !access.writable) {
            this.onNetworkError?.('Không thể ghi tệp vào ổ đĩa Network — vui lòng kết nối lại');
          } else {
            this.onDownloadFailed?.({
              accountId: latestAccount.id,
              fileName: rawName,
              reason: `Không thể ghi tệp "${rawName}" vào ổ đĩa Network`
            });
          }
        });
      }
    });
  }

  private computeSyncDownloadPath(
    account: SocialAccount,
    fileName: string
  ): { fullPath: string; isNetwork: boolean } | null {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const slug = account.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .toLowerCase();
    const folderSlug = slug ? `${slug}_${account.id.slice(-6)}` : account.id;

    const netRoot = this.vault.getNetworkRoot();
    if (netRoot) {
      try {
        if (fsSync.existsSync(netRoot)) {
          return {
            fullPath: path.join(netRoot, 'media', account.platform, folderSlug, ym, fileName),
            isNetwork: true
          };
        }
      } catch {
        return null;
      }
    }

    return null;
  }

  async applyProxy(accountId: string, proxy: AccountProxyConfig): Promise<void> {
    const ses = this.sessions.get(accountId);
    if (!ses) return;

    if (proxy.enabled && proxy.rules.trim()) {
      await ses.setProxy({
        proxyRules: proxy.rules.trim(),
        proxyBypassRules: proxy.bypassRules || '<local>'
      });
    } else {
      await ses.setProxy({ mode: 'system' });
    }
  }

  async flushSession(accountId: string): Promise<void> {
    const ses = this.sessions.get(accountId);
    if (!ses) return;
    await ses.cookies.flushStore().catch(() => {});
    ses.flushStorageData();
  }

  async exportPortableCookies(accountId: string): Promise<PortableCookieRecord[]> {
    const ses = this.sessions.get(accountId);
    if (!ses) return [];
    try {
      const cookies: Cookie[] = await ses.cookies.get({});
      return cookies
        .filter((c) => Boolean(c.domain && c.name))
        .map((c) => {
          const cleanDomain = (c.domain || '').replace(/^\./, '');
          const scheme = c.secure ? 'https' : 'http';
          const cookiePath = c.path || '/';
          return {
            url: `${scheme}://${cleanDomain}${cookiePath}`,
            name: c.name,
            value: c.value,
            domain: c.domain,
            path: c.path,
            secure: c.secure,
            httpOnly: c.httpOnly,
            expirationDate: c.expirationDate,
            sameSite: c.sameSite
          };
        });
    } catch {
      return [];
    }
  }

  private async restorePortableCookiesIfNeeded(
    ses: Session,
    portableCookies: PortableCookieRecord[]
  ): Promise<void> {
    try {
      const existing = await ses.cookies.get({});
      // If Chromium already decrypted cookies on this machine, only inject missing ones
      const existingKeys = new Set(existing.map((c) => `${c.domain}|${c.name}|${c.path}`));

      for (const record of portableCookies) {
        const key = `${record.domain || ''}|${record.name}|${record.path || '/'}`;
        if (existingKeys.has(key)) continue;

        const details: CookiesSetDetails = {
          url: record.url,
          name: record.name,
          value: record.value,
          path: record.path,
          secure: record.secure,
          httpOnly: record.httpOnly,
          expirationDate: record.expirationDate,
          sameSite: record.sameSite
        };
        // Host-only cookies should omit `domain` unless leading dot is specified
        if (record.domain && record.domain.startsWith('.')) {
          details.domain = record.domain;
        }
        await ses.cookies.set(details).catch(() => {});
      }
      await ses.cookies.flushStore().catch(() => {});
    } catch {
      // Non-fatal
    }
  }

  releaseSessionReference(accountId: string): void {
    this.sessions.delete(accountId);
    // Note: intentionally keep `configuredSessions` WeakSet intact because Electron's
    // `session.fromPath(dir)` caches and returns the same Session instance process-wide.
  }
}

export function sanitizeFileName(name: string): string {
  let cleaned = (name || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'download';
  }

  const ext = path.extname(cleaned);
  const base = ext ? cleaned.slice(0, -ext.length) : cleaned;
  if (!base || base === '.' || base === '..') {
    cleaned = `download${ext}`;
  } else if (WINDOWS_RESERVED_NAMES.test(base)) {
    cleaned = `_${cleaned}`;
  }

  return cleaned.slice(0, 180) || 'download';
}

function deduplicateFilePathSync(fullPath: string): string {
  if (!fsSync.existsSync(fullPath)) return fullPath;
  const dir = path.dirname(fullPath);
  const ext = path.extname(fullPath);
  const base = path.basename(fullPath, ext);
  for (let i = 1; i < 1000; i += 1) {
    const candidate = path.join(dir, `${base} (${i})${ext}`);
    if (!fsSync.existsSync(candidate)) return candidate;
  }
  return path.join(dir, `${base}-${Date.now()}${ext}`);
}
