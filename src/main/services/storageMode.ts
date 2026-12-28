import path from 'node:path';
import { isSyncedAccount } from '@shared/platforms';
import type {
  SocialAccount,
  TransferDirection,
  TransferPhase,
  TransferPlan,
  TransferProgress,
  TransferResult
} from '@shared/types';
import type { AppStore } from './appStore';
import {
  freeBytesAt,
  listTree,
  mirrorTree,
  sumBytes,
  TransferCancelledError,
  type MirrorProgress
} from './dataTransfer';
import type { DesktopAppManager } from './desktopAppManager';
import type { NativeZaloManager } from './nativeZaloManager';
import { probePathAccess } from './networkDrive';
import type { NetworkVaultService, PortableCookieRecord } from './networkVault';
import type { SessionManager } from './sessionManager';
import type { ViewManager } from './viewManager';

/** Left free on the destination so Windows and the accounts themselves keep working. */
const HEADROOM_BYTES = 500 * 1024 * 1024;
const NETWORK_WAIT_MS = 3 * 60 * 1000;

export interface StorageModeDeps {
  store: AppStore;
  vault: NetworkVaultService;
  sessionManager: SessionManager;
  viewManager: ViewManager;
  nativeZaloManager: NativeZaloManager;
  desktopApps: DesktopAppManager;
  getDataDir: () => string;
  /** Stops timers and waits for a running sync, so nothing else writes during the move. */
  pauseSync: () => Promise<void>;
  /** Persists the new mode and brings the workspace back in it. */
  applyMode: (useNetwork: boolean, networkPath: string) => Promise<void>;
  /** Puts everything back as it was when a move does not complete. */
  resumePreviousMode: () => Promise<void>;
  onProgress: (progress: TransferProgress) => void;
}

function isNativeZalo(account: SocialAccount): boolean {
  return account.platform === 'zalo' && account.variantId === 'zalo-native';
}

/**
 * Moves everything between the Network Drive and this PC, then switches the storage mode.
 * The source is only read: it stays complete, and the mode changes only after every account and
 * file has been copied and checked.
 */
export class StorageModeSwitcher {
  private readonly deps: StorageModeDeps;
  private abort: AbortController | null = null;
  private progress: TransferProgress | null = null;

  constructor(deps: StorageModeDeps) {
    this.deps = deps;
  }

  isRunning(): boolean {
    return this.abort !== null;
  }

  getProgress(): TransferProgress | null {
    return this.progress;
  }

  cancel(): void {
    this.abort?.abort();
  }

  async plan(direction: TransferDirection, networkPath?: string): Promise<TransferPlan> {
    const { store, vault } = this.deps;
    const settings = store.getSettings();
    const dataDir = this.deps.getDataDir();
    const netPath = (networkPath || settings.networkVaultPath || '').trim();
    const toLocal = direction === 'to-local';
    const plan: TransferPlan = {
      direction,
      ok: false,
      sourcePath: toLocal ? netPath : dataDir,
      targetPath: toLocal ? dataDir : netPath,
      accounts: [],
      staying: store
        .getAccounts()
        .filter((account) => !isSyncedAccount(account))
        .map((account) => account.name),
      mediaFiles: 0,
      mediaBytes: 0,
      totalBytes: 0,
      freeBytes: 0
    };

    if (!netPath) {
      return { ...plan, error: 'Hãy chọn thư mục trên ổ Network trước.' };
    }
    if (toLocal && !settings.networkVaultEnabled) {
      return { ...plan, error: 'App đang lưu trên máy này rồi.' };
    }

    // In network mode the vault may be running on the \\server\share path instead of the letter.
    const netRoot = toLocal ? vault.getNetworkRoot() || netPath : netPath;
    const access = await probePathAccess(netRoot, 8_000);
    if (!access.reachable || !access.writable) {
      return { ...plan, error: access.error || 'Ổ Network chưa kết nối.' };
    }

    try {
      for (const account of this.movableAccounts()) {
        const bytes = toLocal
          ? await vault.measurePendingDownload(account, settings.directNetworkZalo)
          : await vault.measureLocalProfile(account);
        plan.accounts.push({
          id: account.id,
          name: account.name,
          platform: account.platform,
          bytes,
          upToDate: bytes === 0,
          newerCopyFrom:
            !toLocal && bytes > 0 ? await vault.findNewerVaultCopy(account, netRoot) : undefined
        });
        plan.totalBytes += bytes;
      }
      const media = await listTree(path.join(toLocal ? netRoot : dataDir, 'media'));
      plan.mediaFiles = media.length;
      plan.mediaBytes = sumBytes(media);
      plan.totalBytes += plan.mediaBytes;
    } catch (err) {
      return { ...plan, error: `Chưa đọc hết dữ liệu nguồn: ${describe(err)}` };
    }

    plan.freeBytes = await freeBytesAt(toLocal ? dataDir : netRoot);
    if (plan.freeBytes < plan.totalBytes + HEADROOM_BYTES) {
      return {
        ...plan,
        error: `Ổ đích còn ${formatGb(plan.freeBytes)} trống, cần khoảng ${formatGb(plan.totalBytes + HEADROOM_BYTES)}.`
      };
    }
    return { ...plan, ok: true };
  }

  async run(direction: TransferDirection, networkPath?: string): Promise<TransferResult> {
    const base: TransferResult = {
      success: false,
      direction,
      accountsMoved: 0,
      mediaFiles: 0,
      copiedBytes: 0,
      sourcePath: '',
      targetPath: ''
    };
    if (this.abort) {
      return { ...base, error: 'Đang có một lượt chuyển dữ liệu khác.' };
    }

    this.abort = new AbortController();
    const { signal } = this.abort;
    this.progress = {
      direction,
      phase: 'preparing',
      label: 'Đang kiểm tra dữ liệu và dung lượng trống',
      ratio: 0,
      startedAt: new Date().toISOString()
    };
    this.deps.onProgress(this.progress);

    let result = base;
    try {
      const plan = await this.plan(direction, networkPath);
      result = { ...result, sourcePath: plan.sourcePath, targetPath: plan.targetPath };
      if (!plan.ok) throw new Error(plan.error || 'Chưa thể chuyển dữ liệu.');
      this.checkCancelled(signal);

      await this.deps.pauseSync();
      const moved =
        direction === 'to-local'
          ? await this.moveToLocal(plan, signal)
          : await this.moveToNetwork(plan, signal);
      result = { ...result, ...moved, success: true };
      this.report('done', 'Đã chuyển xong', 1);
    } catch (err) {
      const cancelled = err instanceof TransferCancelledError;
      result = { ...result, success: false, cancelled, error: describe(err) };
      await this.deps.resumePreviousMode().catch(() => {});
      this.report(cancelled ? 'cancelled' : 'failed', result.error || '', this.progress?.ratio ?? 0);
    } finally {
      this.abort = null;
      this.progress = null;
    }
    return result;
  }

  private async moveToLocal(
    plan: TransferPlan,
    signal: AbortSignal
  ): Promise<Pick<TransferResult, 'accountsMoved' | 'mediaFiles' | 'copiedBytes'>> {
    const { store, vault, sessionManager } = this.deps;
    const settings = store.getSettings();
    const netRoot = vault.getNetworkRoot();
    // Chromium keeps the files of an opened session locked, and that local copy is the newest one.
    const openedHere = new Set(
      store
        .getAccounts()
        .filter((acc) => sessionManager.getExistingSession(acc.id))
        .map((acc) => acc.id)
    );
    await this.closeEverything();

    let doneBytes = 0;
    for (const account of this.movableAccounts()) {
      this.checkCancelled(signal);
      const planned = plan.accounts.find((a) => a.id === account.id);
      this.report('accounts', `Đang lấy ${account.name} về máy`, ratio(doneBytes, plan.totalBytes));
      if (isNativeZalo(account)) {
        if (settings.directNetworkZalo) {
          await vault.copyLiveZaloHomeToLocal(account.id);
        } else {
          await vault.hydrateNativeZaloProfile(account);
        }
      } else if (!openedHere.has(account.id)) {
        // Also restores the encrypted cookies, which only the vault holds for a profile
        // that was last used on another PC.
        await sessionManager.ensureSession(account);
      }
      doneBytes += planned?.bytes ?? 0;
    }

    const media = await this.mirrorMedia(
      path.join(netRoot, 'media'),
      path.join(this.deps.getDataDir(), 'media'),
      plan,
      doneBytes,
      netRoot,
      signal
    );

    this.report('finishing', 'Đang chuyển sang lưu trên máy này', 0.98);
    for (const account of store.getAccounts()) await vault.releaseProfileLock(account.id);
    await store.updateSettings({ directNetworkZalo: false });
    await this.deps.applyMode(false, settings.networkVaultPath);
    return {
      accountsMoved: this.movableAccounts().length,
      mediaFiles: media.totalFiles,
      copiedBytes: doneBytes + media.copiedBytes
    };
  }

  private async moveToNetwork(
    plan: TransferPlan,
    signal: AbortSignal
  ): Promise<Pick<TransferResult, 'accountsMoved' | 'mediaFiles' | 'copiedBytes'>> {
    const { store, vault, sessionManager } = this.deps;
    const netRoot = plan.targetPath;

    // Cookies are readable only through an open session, and must be exported before the vault is
    // attached: opening a session afterwards could replace the local profile with an older upload.
    const cookies = new Map<string, PortableCookieRecord[]>();
    for (const account of this.movableAccounts()) {
      if (isNativeZalo(account)) continue;
      await sessionManager.ensureSession(account);
      await sessionManager.flushSession(account.id);
      cookies.set(account.id, await sessionManager.exportPortableCookies(account.id));
    }
    await this.closeEverything();

    vault.setNetworkRoot(netRoot);
    try {
      if (!(await vault.ensureVaultInitialized())) {
        throw new Error('Không ghi được vào thư mục trên ổ Network.');
      }

      let doneBytes = 0;
      let accountsMoved = 0;
      for (const account of this.movableAccounts()) {
        this.checkCancelled(signal);
        const planned = plan.accounts.find((a) => a.id === account.id);
        if (!planned?.bytes) continue;
        this.report(
          'accounts',
          `Đang đưa ${account.name} lên ổ Network`,
          ratio(doneBytes, plan.totalBytes)
        );
        const upload = (): ReturnType<NetworkVaultService['syncProfileToNetwork']> =>
          isNativeZalo(account)
            ? vault.syncNativeZaloToNetwork(account, undefined, true, false)
            : vault.syncProfileToNetwork(account, cookies.get(account.id));
        let synced = await upload();
        for (let retry = 0; !synced.success && !synced.conflictOwner && retry < 2; retry += 1) {
          await this.waitForNetwork(netRoot, signal);
          synced = await upload();
        }
        if (!synced.success) throw new Error(`${account.name}: ${synced.error}`);
        await store.updateAccountSyncMeta(account.id, synced.revision, synced.syncedAt);
        doneBytes += planned.bytes;
        accountsMoved += 1;
      }

      const media = await this.mirrorMedia(
        path.join(this.deps.getDataDir(), 'media'),
        path.join(netRoot, 'media'),
        plan,
        doneBytes,
        netRoot,
        signal
      );

      this.report('finishing', 'Đang chuyển sang dùng ổ Network', 0.98);
      await vault.writeVaultManifest(store.getAccounts());
      await this.deps.applyMode(true, netRoot);
      return {
        accountsMoved,
        mediaFiles: media.totalFiles,
        copiedBytes: doneBytes + media.copiedBytes
      };
    } catch (err) {
      vault.setNetworkRoot('');
      throw err;
    }
  }

  private async mirrorMedia(
    src: string,
    dest: string,
    plan: TransferPlan,
    doneBytes: number,
    netRoot: string,
    signal: AbortSignal
  ): ReturnType<typeof mirrorTree> {
    let lastSent = 0;
    const onProgress = (p: MirrorProgress): void => {
      const now = Date.now();
      if (now - lastSent < 120 && p.doneFiles < p.totalFiles) return;
      lastSent = now;
      this.report(
        'media',
        `Đang chuyển ảnh, video và tệp (${p.doneFiles}/${p.totalFiles})`,
        ratio(doneBytes + p.doneBytes, plan.totalBytes),
        p.currentFile
      );
    };
    const media = await mirrorTree(src, dest, {
      signal,
      concurrency: 4,
      onProgress,
      waitForNetwork: () => this.waitForNetwork(netRoot, signal)
    });
    // A share that vanished between the plan and the listing looks like an empty folder.
    if (media.totalFiles < plan.mediaFiles) {
      throw new Error('Ổ Network ngắt giữa lúc đọc danh sách tệp. Hãy thử lại.');
    }
    return media;
  }

  private async waitForNetwork(netRoot: string, signal: AbortSignal): Promise<void> {
    const deadline = Date.now() + NETWORK_WAIT_MS;
    for (;;) {
      this.checkCancelled(signal);
      const access = await probePathAccess(netRoot, 8_000);
      if (access.reachable && access.writable) {
        if (this.progress?.waitingForNetwork) this.emit({ waitingForNetwork: false });
        return;
      }
      if (Date.now() > deadline) {
        throw new Error('Ổ Network mất kết nối quá 3 phút. Dữ liệu nguồn vẫn nguyên, hãy thử lại.');
      }
      this.emit({ waitingForNetwork: true });
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }

  /** WhatsApp, Telegram and LINE keep their data where the app put it, in either mode. */
  private movableAccounts(): SocialAccount[] {
    return this.deps.store.getAccounts().filter(isSyncedAccount);
  }

  private async closeEverything(): Promise<void> {
    const { store, sessionManager, viewManager, nativeZaloManager, desktopApps } = this.deps;
    this.report('preparing', 'Đang đóng các tài khoản để lấy bản đầy đủ', 0);
    await nativeZaloManager.closeAllActiveInstances();
    await desktopApps.closeAll();
    await viewManager.destroyAllViewsForShutdown();
    for (const account of store.getAccounts()) {
      await sessionManager.flushSession(account.id);
    }
  }

  private checkCancelled(signal: AbortSignal): void {
    if (signal.aborted) throw new TransferCancelledError();
  }

  private report(phase: TransferPhase, label: string, value: number, detail?: string): void {
    this.emit({ phase, label, detail, ratio: Math.min(1, Math.max(0, value)), waitingForNetwork: false });
  }

  private emit(patch: Partial<TransferProgress>): void {
    if (!this.progress) return;
    this.progress = { ...this.progress, ...patch };
    this.deps.onProgress(this.progress);
  }
}

function ratio(done: number, total: number): number {
  return total > 0 ? (done / total) * 0.96 : 0.5;
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function formatGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB`;
}
