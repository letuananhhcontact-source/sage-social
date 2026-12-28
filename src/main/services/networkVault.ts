import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  PlatformId,
  SocialAccount,
  VaultSnapshotInfo
} from '@shared/types';
import { assertTreeCopied, copyFileVerified, listTree, mirrorTree, sumBytes } from './dataTransfer';
import { probePathAccess } from './networkDrive';
import { getRustNative } from './rustNative';

export interface PortableCookieRecord {
  url: string;
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  expirationDate?: number;
  sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict';
}

export interface ProfileVaultMeta {
  accountId: string;
  platform: PlatformId;
  accountName: string;
  revision: number;
  syncedAt: string;
  machineName: string;
  fileCount: number;
  totalBytes: number;
  hasIndexedDb: boolean;
  hasPortableCookies: boolean;
}

export interface VaultManifest {
  schemaVersion: number;
  updatedAt: string;
  machineName: string;
  accounts: SocialAccount[];
}

export interface VaultLockInfo {
  machineName: string;
  pid: number;
  lockedAt: string;
  heartbeatAt: string;
}

export interface HydrateResult {
  hydrated: boolean;
  source: 'local' | 'network-current' | 'network-snapshot';
  revision: number;
  portableCookies: PortableCookieRecord[];
  conflict?: VaultLockInfo;
}

export interface SyncProfileResult {
  success: boolean;
  revision: number;
  syncedAt: string;
  totalBytes: number;
  chatDbBytes: number;
  /** Set when another PC holds the account, so nothing was written. */
  conflictOwner?: string;
  error?: string;
}

/**
 * Critical Chromium persistence paths that contain Zalo's encrypted local chat DB (IndexedDB),
 * login session tokens (Local Storage, Network/Cookies), Service Workers, and Preferences.
 * Transient caches (Cache, Code Cache, GPUCache, DawnCache) are intentionally excluded so
 * network drive sync stays fast, small, and immune to cache corruption.
 */
const CRITICAL_PROFILE_ENTRIES = [
  'IndexedDB',
  'Local Storage',
  'Session Storage',
  'Network',
  'Service Worker',
  'WebStorage',
  'Storage',
  'Shared Dictionary',
  'Local State',
  'Preferences',
  'Secure Preferences',
  'Cookies',
  'Cookies-journal'
];

const IGNORED_FILE_NAMES = new Set([
  'LOCK',
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
  'lockfile'
]);

const NATIVE_ZALO_IGNORED_DIRS = new Set([
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'resp_cache',
  'ShaderCache',
  'GrShaderCache',
  'Crashpad',
  'cal',
  'tf-models'
]);

/** Saved files in the local data folder: downloads kept on this PC, and those waiting for the network. */
const LOCAL_FILE_DIRS = ['media', 'downloads'];

const LOCK_STALE_MS = 3 * 60 * 1000;
const DEFAULT_NATIVE_SNAPSHOT_INTERVAL_MS = 30 * 60 * 1000;

export class NetworkVaultService {
  private localRuntimeRoot: string;
  private localDownloadFallbackRoot: string;
  private readonly machineName: string;
  private readonly snapshotIntervalMs: number;
  private networkRoot: string;
  private maxSnapshots: number;
  private activeSyncs = new Set<string>();

  constructor(options: {
    localRuntimeRoot: string;
    localDownloadFallbackRoot: string;
    networkRoot?: string;
    maxSnapshots?: number;
    machineName?: string;
    snapshotIntervalMs?: number;
  }) {
    this.localRuntimeRoot = options.localRuntimeRoot;
    this.localDownloadFallbackRoot = options.localDownloadFallbackRoot;
    this.networkRoot = options.networkRoot?.trim() || '';
    this.maxSnapshots = Math.max(1, options.maxSnapshots ?? 5);
    this.machineName = options.machineName || os.hostname();
    this.snapshotIntervalMs = Math.max(
      0,
      options.snapshotIntervalMs ?? DEFAULT_NATIVE_SNAPSHOT_INTERVAL_MS
    );
  }

  getNetworkRoot(): string {
    return this.networkRoot;
  }

  setNetworkRoot(newPath: string): void {
    this.networkRoot = newPath.trim();
  }

  setMaxSnapshots(max: number): void {
    this.maxSnapshots = Math.max(1, Math.min(20, max));
  }

  getLocalRuntimeRoot(): string {
    return this.localRuntimeRoot;
  }

  setLocalRoots(localRuntimeRoot: string, localDownloadFallbackRoot: string): void {
    this.localRuntimeRoot = localRuntimeRoot;
    this.localDownloadFallbackRoot = localDownloadFallbackRoot;
  }

  /** Size of what `migrateLocalStorageData` would copy. */
  async measureLocalData(dataDir: string): Promise<number> {
    let total = 0;
    for (const sub of ['profiles-runtime', ...LOCAL_FILE_DIRS]) {
      total += sumBytes(
        await listTree(path.join(dataDir, sub), { ignoredDirs: NATIVE_ZALO_IGNORED_DIRS })
      );
    }
    return total;
  }

  /**
   * Copies account profiles and saved files from one local folder (e.g. C:) to another (e.g. D:),
   * skipping volatile caches & lock files. Files that Chromium still holds are left to
   * `finishLocalMove`.
   */
  async migrateLocalStorageData(
    fromDataDir: string,
    toDataDir: string
  ): Promise<{ copiedFiles: number; totalBytes: number }> {
    // `Local State` holds the key Chromium encrypts every cookie with. Without it the moved
    // profiles open logged out.
    const localState = path.join(fromDataDir, 'Local State');
    if ((await pathExists(localState)) && !(await pathExists(path.join(toDataDir, 'Local State')))) {
      await fs.mkdir(toDataDir, { recursive: true });
      await fs.copyFile(localState, path.join(toDataDir, 'Local State'));
    }

    let files = 0;
    let bytes = 0;
    for (const sub of LOCAL_FILE_DIRS) {
      const res = await mirrorTree(path.join(fromDataDir, sub), path.join(toDataDir, sub));
      files += res.totalFiles;
      bytes += res.totalBytes;
    }

    const srcRuntime = path.join(fromDataDir, 'profiles-runtime');
    const destRuntime = path.join(toDataDir, 'profiles-runtime');
    if (!(await pathExists(srcRuntime))) {
      await fs.mkdir(destRuntime, { recursive: true });
      return { copiedFiles: files, totalBytes: bytes };
    }

    // Keeps timestamps, so `finishLocalMove` has only the changed files left to copy.
    const res = await syncDirIncremental(srcRuntime, destRuntime, NATIVE_ZALO_IGNORED_DIRS, false);
    return { copiedFiles: files + res.fileCount, totalBytes: bytes + res.totalBytes };
  }

  /**
   * Second half of a local move, run by the restarted app before it opens any account: copies the
   * files the previous process had locked (cookies above all) or changed until it closed.
   */
  async finishLocalMove(fromDataDir: string, toDataDir: string): Promise<void> {
    const from = path.join(fromDataDir, 'profiles-runtime');
    const to = path.join(toDataDir, 'profiles-runtime');
    for (const profile of await listLocalProfileDirs(from)) {
      const src = path.join(from, profile);
      const dest = path.join(to, profile);
      for (let attempt = 1; ; attempt += 1) {
        await syncDirIncremental(src, dest, NATIVE_ZALO_IGNORED_DIRS, true);
        try {
          await assertTreeCopied(src, dest, NATIVE_ZALO_IGNORED_DIRS, isVolatileProfileFile);
          break;
        } catch (err) {
          // Child processes of the old app may take a moment to let go of their files.
          if (attempt >= 8) throw err;
          await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
        }
      }
    }
  }

  getLocalProfileDir(accountId: string): string {
    return path.join(this.localRuntimeRoot, accountId);
  }

  getLocalNativeZaloHome(accountId: string): string {
    return path.join(this.localRuntimeRoot, '_zalo-native', accountId);
  }

  /** For Windows apps that can be told where to keep their data (Telegram). */
  getLocalAppHome(accountId: string): string {
    return path.join(this.localRuntimeRoot, '_apps', accountId);
  }

  /**
   * Direct live Native Zalo PC home on the Network Drive (`<NetworkRoot>/zalo-live/<accountId>`),
   * keeping 100% of ZaloData, chat DB, media, and cache off local C:/D: drives.
   */
  getDirectNetworkZaloHome(accountId: string): string {
    return path.join(this.networkRoot, 'zalo-live', accountId);
  }

  /**
   * Brings a Zalo PC profile that has been running straight off the Network Drive (`zalo-live`)
   * back to the local runtime folder. The network copy is left untouched.
   */
  async copyLiveZaloHomeToLocal(accountId: string): Promise<boolean> {
    const liveHome = this.getDirectNetworkZaloHome(accountId);
    const liveData = path.join(liveHome, 'AppData', 'Roaming', 'ZaloData');
    if (!(await pathExists(liveData))) return false;
    const localHome = this.getLocalNativeZaloHome(accountId);
    for (const sub of ['AppData', 'Documents', 'Downloads']) {
      const src = path.join(liveHome, sub);
      if (!(await pathExists(src))) continue;
      const dest = path.join(localHome, sub);
      await syncDirIncremental(src, dest, NATIVE_ZALO_IGNORED_DIRS, false);
      await assertTreeCopied(src, dest, NATIVE_ZALO_IGNORED_DIRS, isVolatileProfileFile);
    }
    return true;
  }

  /** Size of what a switch to local storage would have to download for this account. */
  async measurePendingDownload(
    account: SocialAccount,
    preferDirectNetwork: boolean
  ): Promise<number> {
    const isNativeZalo = account.platform === 'zalo' && account.variantId === 'zalo-native';
    if (isNativeZalo && preferDirectNetwork) {
      return computeDirectorySize(this.getDirectNetworkZaloHome(account.id));
    }
    const localDir = isNativeZalo
      ? this.getLocalNativeZaloHome(account.id)
      : this.getLocalProfileDir(account.id);
    const localRev = await this.getLocalRevision(account);
    const hasLocal = isNativeZalo
      ? await pathExists(path.join(localDir, 'AppData', 'Roaming', 'ZaloData', 'config.json'))
      : await directoryHasProfileData(localDir);
    const networkMeta = await this.getVaultCurrentMeta(account);
    if (hasLocal && (!networkMeta || networkMeta.revision <= localRev)) return 0;
    return networkMeta?.totalBytes ?? 0;
  }

  /** Size of what a switch to the Network Drive would upload for this account. */
  async measureLocalProfile(account: SocialAccount): Promise<number> {
    if (account.platform === 'zalo' && account.variantId === 'zalo-native') {
      const home = this.getLocalNativeZaloHome(account.id);
      return (
        (await computeDirectorySize(path.join(home, 'AppData', 'Roaming', 'ZaloData'))) +
        (await computeDirectorySize(path.join(home, 'AppData', 'Local', 'ZaloPC')))
      );
    }
    let total = 0;
    for (const entry of CRITICAL_PROFILE_ENTRIES) {
      total += await computeDirectorySize(path.join(this.getLocalProfileDir(account.id), entry));
    }
    return total;
  }

  /**
   * Resolves the active home directory for a Native Zalo PC account:
   * uses the Network Drive directly when `directNetworkZalo` is enabled and reachable,
   * otherwise falls back to the local runtime folder (on D:).
   */
  async resolveNativeZaloRuntimeHome(
    accountId: string,
    preferDirectNetwork: boolean
  ): Promise<{ homeDir: string; isDirectNetwork: boolean }> {
    if (preferDirectNetwork && this.networkRoot) {
      const access = await this.isReachable(1800);
      if (access.reachable && access.writable) {
        const directHome = this.getDirectNetworkZaloHome(accountId);
        await fs.mkdir(path.join(directHome, 'AppData', 'Roaming'), { recursive: true });
        await fs.mkdir(path.join(directHome, 'AppData', 'Local'), { recursive: true });
        await fs.mkdir(path.join(directHome, 'Documents'), { recursive: true });
        await fs.mkdir(path.join(directHome, 'Downloads'), { recursive: true });
        await fs.mkdir(path.join(directHome, 'Temp'), { recursive: true });
        return { homeDir: directHome, isDirectNetwork: true };
      }
    }

    const localHome = this.getLocalNativeZaloHome(accountId);
    await fs.mkdir(path.join(localHome, 'AppData', 'Roaming'), { recursive: true });
    await fs.mkdir(path.join(localHome, 'AppData', 'Local'), { recursive: true });
    await fs.mkdir(path.join(localHome, 'Documents'), { recursive: true });
    await fs.mkdir(path.join(localHome, 'Downloads'), { recursive: true });
    await fs.mkdir(path.join(localHome, 'Temp'), { recursive: true });
    return { homeDir: localHome, isDirectNetwork: false };
  }

  getVaultProfileRoot(accountId: string): string {
    return path.join(this.networkRoot, 'profiles', accountId);
  }

  getVaultNativeZaloRoot(accountId: string): string {
    return path.join(this.networkRoot, 'zalo-native', accountId);
  }

  getVaultCurrentDir(accountId: string): string {
    return path.join(this.getVaultProfileRoot(accountId), 'current');
  }

  getVaultSnapshotsDir(accountId: string): string {
    return path.join(this.getVaultProfileRoot(accountId), 'snapshots');
  }

  async isReachable(
    timeoutMs = 2500,
    options: { deep?: boolean } = {}
  ): Promise<{ reachable: boolean; writable: boolean; error?: string }> {
    if (!this.networkRoot) {
      return { reachable: false, writable: false, error: 'Chưa cấu hình ổ đĩa Network' };
    }
    return probePathAccess(this.networkRoot, timeoutMs, options);
  }

  async ensureVaultInitialized(): Promise<boolean> {
    if (!this.networkRoot) return false;
    const access = await this.isReachable();
    if (!access.reachable || !access.writable) return false;

    await fs.mkdir(path.join(this.networkRoot, 'profiles'), { recursive: true });
    await fs.mkdir(path.join(this.networkRoot, 'zalo-native'), { recursive: true });
    await fs.mkdir(path.join(this.networkRoot, 'zalo-live'), { recursive: true });
    await fs.mkdir(path.join(this.networkRoot, 'media'), { recursive: true });
    await fs.mkdir(path.join(this.networkRoot, 'chat-backups'), { recursive: true });
    await this.getOrCreateVaultKey();
    return true;
  }

  /**
   * Resolves the network media/chat-attachment directory for an account.
   * Strictly refuses to fall back to local Drive C:/D: storage when the Network Drive
   * is offline so no local download/backup queues accumulate on C: or D:.
   */
  async resolveMediaDownloadDir(
    platform: PlatformId,
    accountName: string,
    accountId: string,
    saveToNetwork: boolean
  ): Promise<{ dir: string; isNetwork: boolean }> {
    const slug = slugifyAccountName(accountName, accountId);
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    if (saveToNetwork && this.networkRoot) {
      const access = await this.isReachable(1500);
      if (access.reachable && access.writable) {
        const target = path.join(this.networkRoot, 'media', platform, slug, ym);
        await fs.mkdir(target, { recursive: true });
        return { dir: target, isNetwork: true };
      }
    }

    return { dir: '', isNetwork: false };
  }

  /**
   * Persists account registry metadata into the Network Vault so a second PC or
   * fresh install can immediately discover and restore all accounts.
   */
  async writeVaultManifest(accounts: SocialAccount[]): Promise<void> {
    if (!this.networkRoot) return;
    const access = await this.isReachable(1500);
    if (!access.reachable || !access.writable) return;

    await fs.mkdir(this.networkRoot, { recursive: true });
    const manifest: VaultManifest = {
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      machineName: this.machineName,
      accounts
    };
    const manifestPath = path.join(this.networkRoot, 'vault-manifest.json');
    await atomicWriteJson(manifestPath, manifest);
  }

  async readVaultManifest(): Promise<VaultManifest | null> {
    if (!this.networkRoot) return null;
    try {
      const raw = await fs.readFile(path.join(this.networkRoot, 'vault-manifest.json'), 'utf8');
      return JSON.parse(raw) as VaultManifest;
    } catch {
      return null;
    }
  }

  /**
   * Acquires or refreshes the profile lockfile on the Network Drive to protect
   * against simultaneous multi-PC corruption of the same Zalo profile.
   */
  async acquireProfileLock(accountId: string): Promise<{ acquired: boolean; conflict?: VaultLockInfo }> {
    if (!this.networkRoot) return { acquired: true };
    const profileRoot = this.getVaultProfileRoot(accountId);
    const lockPath = path.join(profileRoot, '.lock.json');

    try {
      await fs.mkdir(profileRoot, { recursive: true });
      const existing = await this.readJson<VaultLockInfo>(lockPath);
      if (existing && existing.machineName !== this.machineName) {
        const lastBeat = Date.parse(existing.heartbeatAt || existing.lockedAt);
        if (Number.isFinite(lastBeat) && Date.now() - lastBeat < LOCK_STALE_MS) {
          return { acquired: false, conflict: existing };
        }
      }

      const now = new Date().toISOString();
      const lock: VaultLockInfo = {
        machineName: this.machineName,
        pid: process.pid,
        lockedAt: existing?.machineName === this.machineName ? existing.lockedAt : now,
        heartbeatAt: now
      };
      await atomicWriteJson(lockPath, lock);
      return { acquired: true };
    } catch {
      return { acquired: true };
    }
  }

  async releaseProfileLock(accountId: string): Promise<void> {
    if (!this.networkRoot) return;
    const lockPath = path.join(this.getVaultProfileRoot(accountId), '.lock.json');
    try {
      const existing = await this.readJson<VaultLockInfo>(lockPath);
      if (existing && existing.machineName === this.machineName) {
        await fs.unlink(lockPath);
      }
    } catch {
      // Ignore if offline or already deleted
    }
  }

  /**
   * Hydrates the fast local Chromium runtime profile from the Network Drive Vault
   * before mounting a WebContentsView (if local doesn't exist or network revision is newer).
   * Falls back automatically to the latest healthy snapshot if `current` is damaged.
   */
  async hydrateLocalProfile(account: SocialAccount): Promise<HydrateResult> {
    const localDir = this.getLocalProfileDir(account.id);
    await fs.mkdir(localDir, { recursive: true });

    const localMeta =
      (await this.readJson<ProfileVaultMeta>(path.join(localDir, '.sage-meta.json'))) ||
      (await this.readJson<ProfileVaultMeta>(path.join(localDir, '.prism-meta.json')));
    const localRev = localMeta?.revision ?? account.vaultRevision ?? 0;

    if (!this.networkRoot) {
      return { hydrated: false, source: 'local', revision: localRev, portableCookies: [] };
    }

    const access = await this.isReachable(1800);
    if (!access.reachable) {
      return { hydrated: false, source: 'local', revision: localRev, portableCookies: [] };
    }

    const lockResult = await this.acquireProfileLock(account.id);
    const vaultCurrentDir = this.getVaultCurrentDir(account.id);
    const networkMeta = await this.readJson<ProfileVaultMeta>(
      path.join(vaultCurrentDir, 'meta.json')
    );

    const localHasData = await directoryHasProfileData(localDir);

    // Hydrate if local profile is empty OR network has a strictly newer verified revision
    if (networkMeta && (!localHasData || networkMeta.revision > localRev)) {
      const validCurrent = await directoryHasProfileData(vaultCurrentDir);
      if (validCurrent) {
        await downloadVerified(
          async () => {
            await copyProfileEntries(vaultCurrentDir, localDir);
            await assertProfileEntriesCopied(vaultCurrentDir, localDir);
          },
          localHasData ? null : () => removeProfileEntries(localDir)
        );
        await atomicWriteJson(path.join(localDir, '.sage-meta.json'), networkMeta);
        const portableCookies = await this.readPortableCookies(account.id);
        return {
          hydrated: true,
          source: 'network-current',
          revision: networkMeta.revision,
          portableCookies,
          conflict: lockResult.conflict
        };
      }
    }

    // Disaster recovery: if local is empty and `current` is missing/corrupt, check rolling snapshots
    if (!localHasData) {
      const snapshots = await this.listSnapshots(account.id);
      for (const snap of snapshots) {
        const snapDir = path.join(this.getVaultSnapshotsDir(account.id), snap.id);
        if (await directoryHasProfileData(snapDir)) {
          await downloadVerified(
            async () => {
              await copyProfileEntries(snapDir, localDir);
              await assertProfileEntriesCopied(snapDir, localDir);
            },
            () => removeProfileEntries(localDir)
          );
          const snapMeta = await this.readJson<ProfileVaultMeta>(path.join(snapDir, 'meta.json'));
          if (snapMeta) {
            await atomicWriteJson(path.join(localDir, '.sage-meta.json'), snapMeta);
          }
          const portableCookies = await this.readPortableCookies(account.id);
          return {
            hydrated: true,
            source: 'network-snapshot',
            revision: snap.revision,
            portableCookies,
            conflict: lockResult.conflict
          };
        }
      }
    }

    const portableCookies = !localHasData ? await this.readPortableCookies(account.id) : [];
    return {
      hydrated: false,
      source: 'local',
      revision: Math.max(localRev, networkMeta?.revision ?? 0),
      portableCookies,
      conflict: lockResult.conflict
    };
  }

  /**
   * Atomically syncs an account's Chromium persistence state (IndexedDB Zalo chat history,
   * Local Storage, Session Storage, Cookies, Service Workers, Preferences) plus encrypted
   * portable cookies into the Network Drive Vault using staging -> snapshot rotation -> atomic rename.
   */
  async syncProfileToNetwork(
    account: SocialAccount,
    portableCookies?: PortableCookieRecord[]
  ): Promise<SyncProfileResult> {
    if (!this.networkRoot) {
      return {
        success: false,
        revision: account.vaultRevision,
        syncedAt: account.lastSyncedAt || '',
        totalBytes: 0,
        chatDbBytes: 0,
        error: 'Chưa cấu hình đường dẫn ổ đĩa Network'
      };
    }

    if (this.activeSyncs.has(account.id)) {
      return {
        success: false,
        revision: account.vaultRevision,
        syncedAt: account.lastSyncedAt || '',
        totalBytes: 0,
        chatDbBytes: 0,
        error: 'Đang đồng bộ tài khoản này'
      };
    }

    this.activeSyncs.add(account.id);
    try {
      const initialized = await this.ensureVaultInitialized();
      if (!initialized) {
        return {
          success: false,
          revision: account.vaultRevision,
          syncedAt: account.lastSyncedAt || '',
          totalBytes: 0,
          chatDbBytes: 0,
          error: 'Ổ đĩa Network hiện không thể kết nối hoặc không có quyền ghi'
        };
      }

      const localDir = this.getLocalProfileDir(account.id);
      const localExists = await pathExists(localDir);
      if (!localExists) {
        return {
          success: false,
          revision: account.vaultRevision,
          syncedAt: account.lastSyncedAt || '',
          totalBytes: 0,
          chatDbBytes: 0,
          error: 'Chưa có dữ liệu phiên cục bộ'
        };
      }

      const lock = await this.acquireProfileLock(account.id);
      if (!lock.acquired) return lockedByOtherMachine(account, lock.conflict);

      const profileRoot = this.getVaultProfileRoot(account.id);
      const currentDir = this.getVaultCurrentDir(account.id);
      const snapshotsDir = this.getVaultSnapshotsDir(account.id);
      await fs.mkdir(snapshotsDir, { recursive: true });

      const stamp = formatTimestampSlug(new Date());
      const stagingDir = path.join(profileRoot, `.staging-${stamp}-${crypto.randomBytes(3).toString('hex')}`);
      await fs.mkdir(stagingDir, { recursive: true });

      try {
        const stats = await copyProfileEntries(localDir, stagingDir);
        const existingMeta = await this.readJson<ProfileVaultMeta>(path.join(currentDir, 'meta.json'));
        const nextRevision = Math.max(account.vaultRevision || 0, existingMeta?.revision || 0) + 1;
        const syncedAt = new Date().toISOString();

        const chatDbBytes = await computeDirectorySize(path.join(stagingDir, 'IndexedDB'));
        const meta: ProfileVaultMeta = {
          accountId: account.id,
          platform: account.platform,
          accountName: account.name,
          revision: nextRevision,
          syncedAt,
          machineName: this.machineName,
          fileCount: stats.fileCount,
          totalBytes: stats.totalBytes,
          hasIndexedDb: chatDbBytes > 0,
          hasPortableCookies: Boolean(portableCookies && portableCookies.length > 0)
        };

        await atomicWriteJson(path.join(stagingDir, 'meta.json'), meta);

        // Save encrypted portable cookies alongside the vault profile
        if (portableCookies && portableCookies.length > 0) {
          await this.writePortableCookies(account.id, portableCookies);
        }

        // Rotate previous `current` into `snapshots/<stamp>` before promoting staging
        if (await pathExists(currentDir)) {
          const snapshotTarget = path.join(snapshotsDir, `rev-${existingMeta?.revision ?? 0}-${stamp}`);
          await safeMoveDirectory(currentDir, snapshotTarget);
        }

        // Atomically promote staging -> current
        await safeMoveDirectory(stagingDir, currentDir);

        // Prune old rolling snapshots beyond maxSnapshots
        await this.pruneOldSnapshots(account.id);

        // Only update local revision marker after Network Vault write is 100% committed
        await atomicWriteJson(path.join(localDir, '.sage-meta.json'), meta);

        // Mirror Zalo chat IndexedDB summary into chat-backups/zalo/<slug>/status.json
        if (account.platform === 'zalo') {
          const backupDir = path.join(
            this.networkRoot,
            'chat-backups',
            'zalo',
            slugifyAccountName(account.name, account.id)
          );
          await fs.mkdir(backupDir, { recursive: true });
          await atomicWriteJson(path.join(backupDir, 'chat-vault-status.json'), {
            accountId: account.id,
            accountName: account.name,
            revision: nextRevision,
            syncedAt,
            indexedDbBytes: chatDbBytes,
            totalProfileBytes: stats.totalBytes,
            profileVaultPath: currentDir,
            machineName: this.machineName
          });
        }

        return {
          success: true,
          revision: nextRevision,
          syncedAt,
          totalBytes: stats.totalBytes,
          chatDbBytes
        };
      } catch (err) {
        await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
        throw err;
      }
    } catch (err) {
      return {
        success: false,
        revision: account.vaultRevision,
        syncedAt: account.lastSyncedAt || '',
        totalBytes: 0,
        chatDbBytes: 0,
        error: err instanceof Error ? err.message : String(err)
      };
    } finally {
      this.activeSyncs.delete(account.id);
    }
  }

  /**
   * Hydrates a real native Zalo PC profile (`AppData/Roaming/ZaloData` + `zmeta.json` +
   * `AppData/Local/ZaloPC`) from the Network Drive Vault before spawning `Zalo.exe`.
   * When `targetHome` is already on the Network Drive (`zalo-live`), seeds from `zalo-native/current`
   * if `zalo-live` is empty so existing backups transition seamlessly.
   */
  async hydrateNativeZaloProfile(
    account: SocialAccount,
    targetHomeOverride?: string
  ): Promise<HydrateResult> {
    const targetHome = targetHomeOverride || this.getLocalNativeZaloHome(account.id);
    await fs.mkdir(path.join(targetHome, 'AppData', 'Roaming'), { recursive: true });
    await fs.mkdir(path.join(targetHome, 'AppData', 'Local'), { recursive: true });

    const localMeta =
      (await this.readJson<ProfileVaultMeta>(path.join(targetHome, '.sage-meta.json'))) ||
      (await this.readJson<ProfileVaultMeta>(path.join(targetHome, '.prism-meta.json')));
    const localRev = localMeta?.revision ?? account.vaultRevision ?? 0;

    if (!this.networkRoot) {
      return { hydrated: false, source: 'local', revision: localRev, portableCookies: [] };
    }

    const access = await this.isReachable(1800);
    if (!access.reachable) {
      return { hydrated: false, source: 'local', revision: localRev, portableCookies: [] };
    }

    const lockResult = await this.acquireProfileLock(account.id);
    const vaultCurrent = path.join(this.getVaultNativeZaloRoot(account.id), 'current');
    const networkMeta = await this.readJson<ProfileVaultMeta>(path.join(vaultCurrent, 'meta.json'));
    const targetHasData = await pathExists(
      path.join(targetHome, 'AppData', 'Roaming', 'ZaloData', 'config.json')
    );

    if (networkMeta && (!targetHasData || networkMeta.revision > localRev)) {
      if (await pathExists(path.join(vaultCurrent, 'ZaloData'))) {
        await downloadVerified(
          () => copyNativeZaloFromVault(vaultCurrent, targetHome),
          targetHasData ? null : () => removeNativeZaloData(targetHome)
        );
        await atomicWriteJson(path.join(targetHome, '.sage-meta.json'), networkMeta);
        return {
          hydrated: true,
          source: 'network-current',
          revision: networkMeta.revision,
          portableCookies: [],
          conflict: lockResult.conflict
        };
      }
    }

    if (!targetHasData) {
      const snaps = await this.listNativeZaloSnapshots(account.id);
      for (const snap of snaps) {
        const snapDir = path.join(this.getVaultNativeZaloRoot(account.id), 'snapshots', snap.id);
        if (await pathExists(path.join(snapDir, 'ZaloData'))) {
          await downloadVerified(
            () => copyNativeZaloFromVault(snapDir, targetHome),
            () => removeNativeZaloData(targetHome)
          );
          const snapMeta = await this.readJson<ProfileVaultMeta>(path.join(snapDir, 'meta.json'));
          if (snapMeta) {
            await atomicWriteJson(path.join(targetHome, '.sage-meta.json'), snapMeta);
          }
          return {
            hydrated: true,
            source: 'network-snapshot',
            revision: snap.revision,
            portableCookies: [],
            conflict: lockResult.conflict
          };
        }
      }
    }

    return {
      hydrated: false,
      source: 'local',
      revision: Math.max(localRev, networkMeta?.revision ?? 0),
      portableCookies: [],
      conflict: lockResult.conflict
    };
  }

  /**
   * Incrementally syncs a real native Zalo PC profile (`ZaloData` including login tokens,
   * `Database`, `Partitions/zalo/IndexedDB`, `pin-vault-data`, `zsvm.bin`, `config.json`,
   * `ZaloPC`, plus received files -> Network media folder) to the Network Drive Vault.
   *
   * Uses delta comparison (size + mtime) with atomic per-file replacement so 800+ MB Zalo
   * accounts only transfer changed DB/WAL files (~2-15 MB in ~2-5s) instead of saturating
   * LAN/SMB every 5 minutes, while still rotating periodic full recovery snapshots.
   */
  async syncNativeZaloToNetwork(
    account: SocialAccount,
    sourceHomeOverride?: string,
    forceSnapshot = false,
    preferDirectNetwork = false
  ): Promise<SyncProfileResult> {
    if (!this.networkRoot) {
      return {
        success: false,
        revision: account.vaultRevision,
        syncedAt: account.lastSyncedAt || '',
        totalBytes: 0,
        chatDbBytes: 0,
        error: 'Chưa cấu hình đường dẫn ổ đĩa Network'
      };
    }

    if (this.activeSyncs.has(account.id)) {
      return {
        success: false,
        revision: account.vaultRevision,
        syncedAt: account.lastSyncedAt || '',
        totalBytes: 0,
        chatDbBytes: 0,
        error: 'Đang đồng bộ tài khoản Zalo PC này'
      };
    }

    this.activeSyncs.add(account.id);
    try {
      const initialized = await this.ensureVaultInitialized();
      if (!initialized) {
        return {
          success: false,
          revision: account.vaultRevision,
          syncedAt: account.lastSyncedAt || '',
          totalBytes: 0,
          chatDbBytes: 0,
          error: 'Ổ đĩa Network hiện không thể kết nối hoặc không có quyền ghi'
        };
      }

      // Respect preferDirectNetwork so disabling directNetworkZalo syncs local runtime
      // instead of stale zalo-live data (while still falling back cleanly if only one exists).
      const directHome = this.getDirectNetworkZaloHome(account.id);
      const localHome = this.getLocalNativeZaloHome(account.id);
      const hasDirect = await pathExists(path.join(directHome, 'AppData', 'Roaming', 'ZaloData'));
      const hasLocal = await pathExists(path.join(localHome, 'AppData', 'Roaming', 'ZaloData'));
      const sourceHome =
        sourceHomeOverride ||
        (preferDirectNetwork
          ? hasDirect
            ? directHome
            : localHome
          : hasLocal
            ? localHome
            : hasDirect
              ? directHome
              : localHome);
      const sourceZaloData = path.join(sourceHome, 'AppData', 'Roaming', 'ZaloData');
      if (!(await pathExists(sourceZaloData))) {
        return {
          success: false,
          revision: account.vaultRevision,
          syncedAt: account.lastSyncedAt || '',
          totalBytes: 0,
          chatDbBytes: 0,
          error: 'Chưa có dữ liệu Zalo PC (hãy mở tài khoản để khởi tạo)'
        };
      }

      const lock = await this.acquireProfileLock(account.id);
      if (!lock.acquired) return lockedByOtherMachine(account, lock.conflict);

      const vaultRoot = this.getVaultNativeZaloRoot(account.id);
      const currentDir = path.join(vaultRoot, 'current');
      const snapshotsDir = path.join(vaultRoot, 'snapshots');
      await fs.mkdir(currentDir, { recursive: true });
      await fs.mkdir(snapshotsDir, { recursive: true });

      // Remove any orphaned .staging-* directories left by previous interrupted runs
      await cleanupStaleStagingDirs(vaultRoot);

      const existingMeta = await this.readJson<ProfileVaultMeta>(path.join(currentDir, 'meta.json'));
      const stamp = formatTimestampSlug(new Date());

      // Take a rolling recovery snapshot periodically (e.g. every 30 min, or on first backup /
      // forced snapshot / app shutdown) without deleting or moving `current` out from under SMB.
      if (existingMeta && (await pathExists(path.join(currentDir, 'ZaloData')))) {
        const existingSnapshots = await this.listNativeZaloSnapshots(account.id);
        const latestSnapMs =
          existingSnapshots.length > 0 ? Date.parse(existingSnapshots[0].createdAt) : 0;
        const snapshotDue =
          forceSnapshot ||
          existingSnapshots.length === 0 ||
          !Number.isFinite(latestSnapMs) ||
          Date.now() - latestSnapMs >= this.snapshotIntervalMs;

        if (snapshotDue) {
          const snapshotTarget = path.join(
            snapshotsDir,
            `rev-${existingMeta.revision ?? 0}-${stamp}`
          );
          await copyDirTolerant(currentDir, snapshotTarget, NATIVE_ZALO_IGNORED_DIRS);
          await this.pruneOldNativeSnapshots(account.id);
        }
      }

      // Incremental delta sync directly into `current` (only copies new/modified files!)
      const stats = await syncNativeZaloIncremental(sourceHome, currentDir);
      const nextRevision = Math.max(account.vaultRevision || 0, existingMeta?.revision || 0) + 1;
      const syncedAt = new Date().toISOString();

      // Measure chat DB size from local sourceHome (instant NTFS read instead of SMB walk)
      const chatDbBytes =
        (await computeDirectorySize(
          path.join(sourceZaloData, 'Partitions', 'zalo', 'IndexedDB')
        )) +
        (await computeDirectorySize(path.join(sourceZaloData, 'Database'))) +
        (await computeDirectorySize(path.join(sourceHome, 'ChatDB')));

      const meta: ProfileVaultMeta = {
        accountId: account.id,
        platform: 'zalo',
        accountName: account.name,
        revision: nextRevision,
        syncedAt,
        machineName: this.machineName,
        fileCount: stats.fileCount,
        totalBytes: stats.totalBytes,
        hasIndexedDb: chatDbBytes > 0,
        hasPortableCookies: true
      };

      await atomicWriteJson(path.join(currentDir, 'meta.json'), meta);

      // Incrementally mirror Zalo Received Files & Downloads into `<NetworkRoot>/media/zalo/<slug>/`
      const slug = slugifyAccountName(account.name, account.id);
      const netMediaTarget = path.join(this.networkRoot, 'media', 'zalo', slug);
      for (const sub of [
        path.join(sourceHome, 'Documents', 'Zalo Received Files'),
        path.join(sourceHome, 'Downloads'),
        // Where Zalo saves files when it was opened while the Network Drive was down
        path.join(path.dirname(this.localRuntimeRoot), 'media', 'zalo', slug)
      ]) {
        if (await pathExists(sub)) {
          await syncDirIncremental(sub, netMediaTarget, NATIVE_ZALO_IGNORED_DIRS, false);
        }
      }

      // Only record revision marker after Network Vault write succeeded
      await atomicWriteJson(path.join(sourceHome, '.sage-meta.json'), meta);

      const backupDir = path.join(this.networkRoot, 'chat-backups', 'zalo', slug);
      await fs.mkdir(backupDir, { recursive: true });
      await atomicWriteJson(path.join(backupDir, 'chat-vault-status.json'), {
        mode: sourceHome === directHome ? 'native-zalo-pc-direct-network' : 'native-zalo-pc',
        syncEngine: getRustNative() ? 'rust-rayon' : 'node-fs',
        accountId: account.id,
        accountName: account.name,
        revision: nextRevision,
        syncedAt,
        indexedDbBytes: chatDbBytes,
        totalProfileBytes: stats.totalBytes,
        copiedBytesThisSync: stats.copiedBytes,
        copiedFilesThisSync: stats.copiedFiles,
        liveProfilePath: sourceHome,
        profileVaultPath: currentDir,
        mediaVaultPath: netMediaTarget,
        machineName: this.machineName
      });

      return {
        success: true,
        revision: nextRevision,
        syncedAt,
        totalBytes: stats.totalBytes,
        chatDbBytes
      };
    } catch (err) {
      return {
        success: false,
        revision: account.vaultRevision,
        syncedAt: account.lastSyncedAt || '',
        totalBytes: 0,
        chatDbBytes: 0,
        error: err instanceof Error ? err.message : String(err)
      };
    } finally {
      this.activeSyncs.delete(account.id);
    }
  }

  async listNativeZaloSnapshots(accountId: string): Promise<VaultSnapshotInfo[]> {
    if (!this.networkRoot) return [];
    const snapshotsDir = path.join(this.getVaultNativeZaloRoot(accountId), 'snapshots');
    try {
      const entries = await fs.readdir(snapshotsDir, { withFileTypes: true });
      const list: VaultSnapshotInfo[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const snapPath = path.join(snapshotsDir, entry.name);
        const meta = await this.readJson<ProfileVaultMeta>(path.join(snapPath, 'meta.json'));
        const stat = await fs.stat(snapPath);
        list.push({
          id: entry.name,
          accountId,
          createdAt: meta?.syncedAt || stat.mtime.toISOString(),
          sizeBytes: meta?.totalBytes ?? (await computeDirectorySize(snapPath)),
          revision: meta?.revision ?? 0,
          machineName: meta?.machineName || 'Unknown'
        });
      }
      return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } catch {
      return [];
    }
  }

  /**
   * Lists rolling verified snapshots stored on the Network Drive for an account.
   */
  async listSnapshots(accountId: string, isNativeZalo = false): Promise<VaultSnapshotInfo[]> {
    if (isNativeZalo) {
      return this.listNativeZaloSnapshots(accountId);
    }
    if (!this.networkRoot) return [];
    const snapshotsDir = this.getVaultSnapshotsDir(accountId);
    try {
      const entries = await fs.readdir(snapshotsDir, { withFileTypes: true });
      const list: VaultSnapshotInfo[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const snapPath = path.join(snapshotsDir, entry.name);
        const meta = await this.readJson<ProfileVaultMeta>(path.join(snapPath, 'meta.json'));
        const stat = await fs.stat(snapPath);
        list.push({
          id: entry.name,
          accountId,
          createdAt: meta?.syncedAt || stat.mtime.toISOString(),
          sizeBytes: meta?.totalBytes ?? (await computeDirectorySize(snapPath)),
          revision: meta?.revision ?? 0,
          machineName: meta?.machineName || 'Unknown'
        });
      }
      return list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } catch {
      return [];
    }
  }

  async getVaultCurrentMeta(
    account: SocialAccount,
    vaultRoot = this.networkRoot
  ): Promise<ProfileVaultMeta | null> {
    if (!vaultRoot) return null;
    const isNative = account.platform === 'zalo' && account.variantId === 'zalo-native';
    return this.readJson<ProfileVaultMeta>(
      path.join(vaultRoot, isNative ? 'zalo-native' : 'profiles', account.id, 'current', 'meta.json')
    );
  }

  /** Name of the PC that put a newer copy of this account in the vault than the one kept here. */
  async findNewerVaultCopy(account: SocialAccount, vaultRoot: string): Promise<string | undefined> {
    const localRev = await this.getLocalRevision(account);
    const vaultMeta = await this.getVaultCurrentMeta(account, vaultRoot);
    return vaultMeta && vaultMeta.revision > localRev ? vaultMeta.machineName : undefined;
  }

  private async getLocalRevision(account: SocialAccount): Promise<number> {
    const isNative = account.platform === 'zalo' && account.variantId === 'zalo-native';
    const localDir = isNative
      ? this.getLocalNativeZaloHome(account.id)
      : this.getLocalProfileDir(account.id);
    const meta =
      (await this.readJson<ProfileVaultMeta>(path.join(localDir, '.sage-meta.json'))) ||
      (await this.readJson<ProfileVaultMeta>(path.join(localDir, '.prism-meta.json')));
    return meta?.revision ?? account.vaultRevision ?? 0;
  }

  /**
   * Archives the current Native Zalo PC vault copy into snapshots/ and removes `current`
   * before a clean DB reset so the reset account is not immediately re-hydrated with corrupt DB files.
   */
  async archiveNativeZaloCurrentForReset(accountId: string): Promise<void> {
    if (!this.networkRoot) return;
    const access = await this.isReachable(1500);
    if (!access.reachable || !access.writable) return;

    const vaultRoot = this.getVaultNativeZaloRoot(accountId);
    const currentDir = path.join(vaultRoot, 'current');
    if (!(await pathExists(currentDir))) return;

    const snapshotsDir = path.join(vaultRoot, 'snapshots');
    await fs.mkdir(snapshotsDir, { recursive: true });
    const existingMeta = await this.readJson<ProfileVaultMeta>(path.join(currentDir, 'meta.json'));
    const stamp = formatTimestampSlug(new Date());

    if (await pathExists(path.join(currentDir, 'ZaloData'))) {
      const safetyTarget = path.join(
        snapshotsDir,
        `rev-${existingMeta?.revision ?? 0}-${stamp}-pre-reset`
      );
      await safeMoveDirectory(currentDir, safetyTarget);
      await this.pruneOldNativeSnapshots(accountId);
    } else {
      await fs.rm(currentDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Restores a specific snapshot from the Network Drive into the local runtime directory
   * AND promotes it as the active vault copy with a bumped revision (archiving the previous
   * `current` into `snapshots/` first) so subsequent hydration never overwrites the restore.
   */
  async restoreSnapshot(
    account: SocialAccount,
    snapshotId: string,
    preferDirectNetwork = false
  ): Promise<boolean> {
    if (!this.networkRoot) return false;

    const stamp = formatTimestampSlug(new Date());
    const restoredAt = new Date().toISOString();

    if (account.platform === 'zalo' && account.variantId === 'zalo-native') {
      const vaultRoot = this.getVaultNativeZaloRoot(account.id);
      const snapshotsDir = path.join(vaultRoot, 'snapshots');
      const snapDir = path.join(snapshotsDir, snapshotId);
      if (!(await pathExists(snapDir))) return false;

      const currentDir = path.join(vaultRoot, 'current');
      const existingCurrentMeta = await this.readJson<ProfileVaultMeta>(
        path.join(currentDir, 'meta.json')
      );
      const snapMeta = await this.readJson<ProfileVaultMeta>(path.join(snapDir, 'meta.json'));
      const newRevision =
        Math.max(
          existingCurrentMeta?.revision ?? 0,
          account.vaultRevision ?? 0,
          snapMeta?.revision ?? 0
        ) + 1;

      const stagingDir = path.join(
        vaultRoot,
        `.staging-restore-${stamp}-${crypto.randomBytes(3).toString('hex')}`
      );
      await fs.mkdir(stagingDir, { recursive: true });

      try {
        const stats = await copyDirTolerant(snapDir, stagingDir, NATIVE_ZALO_IGNORED_DIRS);
        const promotedMeta: ProfileVaultMeta = {
          accountId: account.id,
          platform: 'zalo',
          accountName: account.name,
          revision: newRevision,
          syncedAt: restoredAt,
          machineName: this.machineName,
          fileCount: snapMeta?.fileCount ?? stats.fileCount,
          totalBytes: snapMeta?.totalBytes ?? stats.totalBytes,
          hasIndexedDb: snapMeta?.hasIndexedDb ?? true,
          hasPortableCookies: true
        };
        await atomicWriteJson(path.join(stagingDir, 'meta.json'), promotedMeta);

        if (await pathExists(currentDir)) {
          if (await pathExists(path.join(currentDir, 'ZaloData'))) {
            const safetyTarget = path.join(
              snapshotsDir,
              `rev-${existingCurrentMeta?.revision ?? 0}-${stamp}-pre-restore`
            );
            await safeMoveDirectory(currentDir, safetyTarget);
          } else {
            await fs.rm(currentDir, { recursive: true, force: true }).catch(() => {});
          }
        }

        await safeMoveDirectory(stagingDir, currentDir);
        await this.pruneOldNativeSnapshots(account.id);

        const targetHome = preferDirectNetwork
          ? this.getDirectNetworkZaloHome(account.id)
          : this.getLocalNativeZaloHome(account.id);
        await fs
          .rm(path.join(targetHome, 'AppData', 'Roaming', 'ZaloData'), {
            recursive: true,
            force: true
          })
          .catch(() => {});
        await fs
          .rm(path.join(targetHome, 'AppData', 'Local', 'ZaloPC'), {
            recursive: true,
            force: true
          })
          .catch(() => {});
        await copyNativeZaloFromVault(currentDir, targetHome);
        await atomicWriteJson(path.join(targetHome, '.sage-meta.json'), promotedMeta);
        return true;
      } catch {
        await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
        return false;
      }
    }

    const profileRoot = this.getVaultProfileRoot(account.id);
    const snapshotsDir = this.getVaultSnapshotsDir(account.id);
    const snapDir = path.join(snapshotsDir, snapshotId);
    if (!(await pathExists(snapDir))) return false;

    const currentDir = this.getVaultCurrentDir(account.id);
    const existingCurrentMeta = await this.readJson<ProfileVaultMeta>(
      path.join(currentDir, 'meta.json')
    );
    const snapMeta = await this.readJson<ProfileVaultMeta>(path.join(snapDir, 'meta.json'));
    const newRevision =
      Math.max(
        existingCurrentMeta?.revision ?? 0,
        account.vaultRevision ?? 0,
        snapMeta?.revision ?? 0
      ) + 1;

    const stagingDir = path.join(
      profileRoot,
      `.staging-restore-${stamp}-${crypto.randomBytes(3).toString('hex')}`
    );
    await fs.mkdir(stagingDir, { recursive: true });

    try {
      const stats = await copyProfileEntries(snapDir, stagingDir);
      const promotedMeta: ProfileVaultMeta = {
        accountId: account.id,
        platform: account.platform,
        accountName: account.name,
        revision: newRevision,
        syncedAt: restoredAt,
        machineName: this.machineName,
        fileCount: snapMeta?.fileCount ?? stats.fileCount,
        totalBytes: snapMeta?.totalBytes ?? stats.totalBytes,
        hasIndexedDb: snapMeta?.hasIndexedDb ?? false,
        hasPortableCookies: snapMeta?.hasPortableCookies ?? false
      };
      await atomicWriteJson(path.join(stagingDir, 'meta.json'), promotedMeta);

      if (await pathExists(currentDir)) {
        const safetyTarget = path.join(
          snapshotsDir,
          `rev-${existingCurrentMeta?.revision ?? 0}-${stamp}-pre-restore`
        );
        await safeMoveDirectory(currentDir, safetyTarget);
      }

      await safeMoveDirectory(stagingDir, currentDir);
      await this.pruneOldSnapshots(account.id);

      const localDir = this.getLocalProfileDir(account.id);
      await fs.rm(localDir, { recursive: true, force: true }).catch(() => {});
      await fs.mkdir(localDir, { recursive: true });
      await copyProfileEntries(currentDir, localDir);
      await atomicWriteJson(path.join(localDir, '.sage-meta.json'), promotedMeta);
      return true;
    } catch {
      await fs.rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      return false;
    }
  }

  /**
   * Measures local/network chat DB (`IndexedDB`) and downloaded media size for dashboard reporting.
   */
  async getAccountStorageMetrics(
    account: SocialAccount,
    preferDirectNetwork = false
  ): Promise<{
    chatDbBytes: number;
    mediaBytes: number;
  }> {
    const isNativeZalo = account.platform === 'zalo' && account.variantId === 'zalo-native';
    let chatDbBytes = 0;
    if (isNativeZalo) {
      const directHome = this.networkRoot ? this.getDirectNetworkZaloHome(account.id) : '';
      const localHome = this.getLocalNativeZaloHome(account.id);
      const hasDirect =
        Boolean(directHome) &&
        (await pathExists(path.join(directHome, 'AppData', 'Roaming', 'ZaloData')));
      const hasLocal = await pathExists(path.join(localHome, 'AppData', 'Roaming', 'ZaloData'));
      const activeHome = preferDirectNetwork
        ? hasDirect
          ? directHome
          : localHome
        : hasLocal
          ? localHome
          : hasDirect
            ? directHome
            : localHome;
      chatDbBytes =
        (await computeDirectorySize(
          path.join(activeHome, 'AppData', 'Roaming', 'ZaloData', 'Partitions', 'zalo', 'IndexedDB')
        )) +
        (await computeDirectorySize(
          path.join(activeHome, 'AppData', 'Roaming', 'ZaloData', 'Database')
        )) +
        (await computeDirectorySize(path.join(activeHome, 'ChatDB')));
    } else {
      chatDbBytes = await computeDirectorySize(
        path.join(this.getLocalProfileDir(account.id), 'IndexedDB')
      );
    }

    let mediaBytes = 0;
    if (this.networkRoot) {
      const slug = slugifyAccountName(account.name, account.id);
      const netMediaDir = path.join(this.networkRoot, 'media', account.platform, slug);
      mediaBytes = await computeDirectorySize(netMediaDir);
    }
    return { chatDbBytes, mediaBytes };
  }

  /** Local folder a download is written to first; mirrors `media/<platform>/<account>/<month>`. */
  getDownloadQueueDir(account: SocialAccount, now = new Date()): string {
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    return path.join(
      this.localDownloadFallbackRoot,
      account.platform,
      slugifyAccountName(account.name, account.id),
      ym
    );
  }

  /**
   * Moves one finished download from the local queue to the same place under `media/` on the
   * Network Drive. The local file is removed only after the network copy has been checked.
   */
  async moveQueuedDownloadToNetwork(queuedFile: string): Promise<string> {
    const rel = path.relative(this.localDownloadFallbackRoot, queuedFile);
    if (!this.networkRoot || !rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('Tệp không nằm trong hàng chờ tải xuống');
    }
    const parsed = path.parse(path.join(this.networkRoot, 'media', rel));
    let dest = path.join(parsed.dir, parsed.base);
    for (let i = 2; await pathExists(dest); i += 1) {
      dest = path.join(parsed.dir, `${parsed.name} (${i})${parsed.ext}`);
    }
    await copyFileVerified(queuedFile, dest);
    await fs.unlink(queuedFile).catch(() => {});
    return dest;
  }

  /**
   * Moves any media files downloaded while the network drive was offline onto the Network Drive.
   */
  async flushQueuedDownloadsToNetwork(): Promise<number> {
    if (!this.networkRoot) return 0;
    const access = await this.isReachable(4000);
    if (!access.reachable || !access.writable) return 0;
    if (!(await pathExists(this.localDownloadFallbackRoot))) return 0;

    let movedCount = 0;
    const walk = async (dir: string): Promise<void> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const fullSrc = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(fullSrc);
        } else if (entry.isFile()) {
          // Chromium is still writing this one.
          if (entry.name.endsWith('.crdownload')) continue;
          await this.moveQueuedDownloadToNetwork(fullSrc);
          movedCount += 1;
        }
      }
    };

    try {
      await walk(this.localDownloadFallbackRoot);
    } catch {
      // Partial flush is safe; remaining files retry next cycle
    }
    return movedCount;
  }

  async deleteAccountData(accountId: string, deleteFromNetwork: boolean): Promise<void> {
    await fs.rm(this.getLocalProfileDir(accountId), { recursive: true, force: true }).catch(() => {});
    await fs.rm(this.getLocalNativeZaloHome(accountId), { recursive: true, force: true }).catch(() => {});
    await fs.rm(this.getLocalAppHome(accountId), { recursive: true, force: true }).catch(() => {});
    if (deleteFromNetwork && this.networkRoot) {
      await fs.rm(this.getVaultProfileRoot(accountId), { recursive: true, force: true }).catch(() => {});
      await fs.rm(this.getVaultNativeZaloRoot(accountId), { recursive: true, force: true }).catch(() => {});
      await fs.rm(this.getDirectNetworkZaloHome(accountId), { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Encrypts decrypted Chromium cookies using AES-256-GCM with the Vault's key
   * so sessions (especially Zalo) can survive cross-PC migrations where Windows DPAPI differs.
   */
  async writePortableCookies(
    accountId: string,
    cookies: PortableCookieRecord[]
  ): Promise<void> {
    if (!this.networkRoot) return;
    const key = await this.getOrCreateVaultKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const plaintext = Buffer.from(JSON.stringify(cookies), 'utf8');
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    const targetPath = path.join(this.getVaultProfileRoot(accountId), 'portable-session.enc.json');
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await atomicWriteJson(targetPath, {
      version: 1,
      algorithm: 'aes-256-gcm',
      updatedAt: new Date().toISOString(),
      iv: iv.toString('base64'),
      tag: authTag.toString('base64'),
      data: encrypted.toString('base64')
    });
  }

  async readPortableCookies(accountId: string): Promise<PortableCookieRecord[]> {
    if (!this.networkRoot) return [];
    try {
      const targetPath = path.join(this.getVaultProfileRoot(accountId), 'portable-session.enc.json');
      const payload = await this.readJson<{
        iv: string;
        tag: string;
        data: string;
      }>(targetPath);
      if (!payload?.iv || !payload?.tag || !payload?.data) return [];

      const key = await this.getOrCreateVaultKey();
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        key,
        Buffer.from(payload.iv, 'base64')
      );
      decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(payload.data, 'base64')),
        decipher.final()
      ]);
      const parsed = JSON.parse(decrypted.toString('utf8'));
      return Array.isArray(parsed) ? (parsed as PortableCookieRecord[]) : [];
    } catch {
      return [];
    }
  }

  private async getOrCreateVaultKey(): Promise<Buffer> {
    const keyPath = path.join(this.networkRoot, '.vault-key');
    try {
      const raw = (await fs.readFile(keyPath, 'utf8')).trim();
      const buf = Buffer.from(raw, 'hex');
      if (buf.length === 32) return buf;
    } catch (err) {
      // Only a missing file means "new vault". Replacing the key after a network hiccup would make
      // every saved login on the vault unreadable.
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      if (!(await pathExists(this.networkRoot))) throw err;
    }
    const fresh = crypto.randomBytes(32);
    await fs.mkdir(this.networkRoot, { recursive: true });
    await fs.writeFile(keyPath, fresh.toString('hex'), 'utf8');
    return fresh;
  }

  private async pruneOldSnapshots(accountId: string): Promise<void> {
    const snapshots = await this.listSnapshots(accountId, false);
    if (snapshots.length <= this.maxSnapshots) return;
    const toRemove = snapshots.slice(this.maxSnapshots);
    for (const snap of toRemove) {
      const dir = path.join(this.getVaultSnapshotsDir(accountId), snap.id);
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async pruneOldNativeSnapshots(accountId: string): Promise<void> {
    const snapshots = await this.listNativeZaloSnapshots(accountId);
    if (snapshots.length <= this.maxSnapshots) return;
    const toRemove = snapshots.slice(this.maxSnapshots);
    for (const snap of toRemove) {
      const dir = path.join(this.getVaultNativeZaloRoot(accountId), 'snapshots', snap.id);
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async readJson<T>(filePath: string): Promise<T | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
}

function lockedByOtherMachine(
  account: SocialAccount,
  conflict?: VaultLockInfo
): SyncProfileResult {
  return {
    success: false,
    revision: account.vaultRevision,
    syncedAt: account.lastSyncedAt || '',
    totalBytes: 0,
    chatDbBytes: 0,
    conflictOwner: conflict?.machineName,
    error: `Tài khoản đang mở trên máy "${conflict?.machineName || 'khác'}" nên chưa ghi đè dữ liệu trên ổ Network`
  };
}

/**
 * Runs a vault -> PC copy with retries. When the profile was empty beforehand, a copy that never
 * completes is removed again: opening it would log the account out and later overwrite the good
 * copy on the Network Drive.
 */
async function downloadVerified(
  copy: () => Promise<void>,
  discardPartial: (() => Promise<void>) | null
): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await copy();
      return;
    } catch (err) {
      if (attempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
        continue;
      }
      await discardPartial?.();
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Chưa tải đủ dữ liệu tài khoản từ ổ Network: ${reason}`);
    }
  }
}

/** `<account>` for web accounts, `_zalo-native/<account>` for Zalo PC, `_apps/<account>` for others. */
async function listLocalProfileDirs(runtimeRoot: string): Promise<string[]> {
  const subDirs = async (dir: string): Promise<string[]> =>
    (await fs.readdir(dir, { withFileTypes: true }).catch(() => []))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  const grouped = ['_zalo-native', '_apps'];
  const nested = await Promise.all(
    grouped.map(async (group) =>
      (await subDirs(path.join(runtimeRoot, group))).map((name) => path.join(group, name))
    )
  );
  return [
    ...(await subDirs(runtimeRoot)).filter((name) => !grouped.includes(name)),
    ...nested.flat()
  ];
}

async function removeProfileEntries(profileDir: string): Promise<void> {
  for (const entryName of CRITICAL_PROFILE_ENTRIES) {
    await fs.rm(path.join(profileDir, entryName), { recursive: true, force: true }).catch(() => {});
  }
}

async function removeNativeZaloData(home: string): Promise<void> {
  for (const target of [
    path.join(home, 'AppData', 'Roaming', 'ZaloData'),
    path.join(home, 'AppData', 'Local', 'ZaloPC')
  ]) {
    await fs.rm(target, { recursive: true, force: true }).catch(() => {});
  }
}

function isVolatileProfileFile(name: string): boolean {
  return IGNORED_FILE_NAMES.has(name) || name.endsWith('.tmp') || name.endsWith('-shm');
}

/** A share that drops mid-copy must not leave a partial profile marked as up to date. */
async function assertProfileEntriesCopied(srcRoot: string, destRoot: string): Promise<void> {
  for (const entryName of CRITICAL_PROFILE_ENTRIES) {
    const src = path.join(srcRoot, entryName);
    const stat = await fs.stat(src).catch(() => null);
    if (!stat?.isDirectory()) continue;
    await assertTreeCopied(src, path.join(destRoot, entryName), undefined, isVolatileProfileFile);
  }
}

async function copyProfileEntries(
  srcRoot: string,
  destRoot: string
): Promise<{ fileCount: number; totalBytes: number }> {
  let fileCount = 0;
  let totalBytes = 0;

  for (const entryName of CRITICAL_PROFILE_ENTRIES) {
    const src = path.join(srcRoot, entryName);
    if (!(await pathExists(src))) continue;
    const dest = path.join(destRoot, entryName);
    const stat = await fs.stat(src).catch(() => null);
    if (!stat) continue;

    if (stat.isDirectory()) {
      const res = await copyDirTolerant(src, dest);
      fileCount += res.fileCount;
      totalBytes += res.totalBytes;
    } else if (stat.isFile()) {
      if (IGNORED_FILE_NAMES.has(entryName)) continue;
      await fs.mkdir(path.dirname(dest), { recursive: true });
      const copied = await copyFileWithRetry(src, dest);
      if (copied) {
        fileCount += 1;
        totalBytes += stat.size;
      }
    }
  }

  return { fileCount, totalBytes };
}

async function copyDirTolerant(
  srcDir: string,
  destDir: string,
  ignoredDirs?: Set<string>
): Promise<{ fileCount: number; totalBytes: number }> {
  const native = getRustNative();
  if (native) {
    const res = await native.copyDirTolerantNative(
      srcDir,
      destDir,
      ignoredDirs ? Array.from(ignoredDirs) : []
    );
    return { fileCount: res.fileCount, totalBytes: res.totalBytes };
  }

  await fs.mkdir(destDir, { recursive: true });
  let fileCount = 0;
  let totalBytes = 0;

  const entries = await fs.readdir(srcDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (
      IGNORED_FILE_NAMES.has(entry.name) ||
      entry.name.endsWith('.tmp') ||
      entry.name.endsWith('-shm')
    ) {
      continue;
    }
    if (entry.isDirectory() && ignoredDirs?.has(entry.name)) continue;
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      const sub = await copyDirTolerant(src, dest, ignoredDirs);
      fileCount += sub.fileCount;
      totalBytes += sub.totalBytes;
    } else if (entry.isFile()) {
      const stat = await fs.stat(src).catch(() => null);
      if (!stat) continue;
      const copied = await copyFileWithRetry(src, dest);
      if (copied) {
        fileCount += 1;
        totalBytes += stat.size;
      }
    }
  }
  return { fileCount, totalBytes };
}

interface IncrementalSyncStats {
  fileCount: number;
  totalBytes: number;
  copiedFiles: number;
  copiedBytes: number;
}

async function cleanupStaleStagingDirs(vaultRoot: string): Promise<void> {
  const entries = await fs.readdir(vaultRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.startsWith('.staging-')) {
      await fs.rm(path.join(vaultRoot, entry.name), { recursive: true, force: true }).catch(() => {});
    }
  }
}

/**
 * Incrementally mirrors `srcDir` into `destDir` over SMB/LAN:
 * - Unchanged files (same size & mtime within <2ms tolerance, plus byte check on
 *   sub-2s small files to catch same-millisecond clock-quantum in-place edits) are skipped.
 * - Modified/new files are copied via a sibling `.sage-tmp` and renamed atomically.
 * - Optionally prunes stale destination files/dirs that no longer exist in `srcDir`,
 *   ONLY after `readdir(srcDir)` succeeds cleanly (never wipes dest on read error).
 */
async function syncDirIncremental(
  srcDir: string,
  destDir: string,
  ignoredDirs?: Set<string>,
  pruneRemoved = true
): Promise<IncrementalSyncStats> {
  const native = getRustNative();
  if (native) {
    const res = await native.syncDirIncrementalNative(
      srcDir,
      destDir,
      ignoredDirs ? Array.from(ignoredDirs) : [],
      pruneRemoved
    );
    return {
      fileCount: res.fileCount,
      totalBytes: res.totalBytes,
      copiedFiles: res.copiedFiles,
      copiedBytes: res.copiedBytes
    };
  }

  let srcEntries: import('node:fs').Dirent[];
  try {
    srcEntries = await fs.readdir(srcDir, { withFileTypes: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      return { fileCount: 0, totalBytes: 0, copiedFiles: 0, copiedBytes: 0 };
    }
    // Never run pruneRemoved with an empty liveNames set on transient read errors!
    throw err;
  }

  await fs.mkdir(destDir, { recursive: true });
  let fileCount = 0;
  let totalBytes = 0;
  let copiedFiles = 0;
  let copiedBytes = 0;

  const liveNames = new Set<string>();

  for (const entry of srcEntries) {
    if (
      IGNORED_FILE_NAMES.has(entry.name) ||
      entry.name.endsWith('.tmp') ||
      entry.name.endsWith('.sage-tmp') ||
      entry.name.endsWith('.prism-tmp') ||
      entry.name.endsWith('-shm')
    ) {
      continue;
    }
    if (entry.isDirectory() && ignoredDirs?.has(entry.name)) continue;

    liveNames.add(entry.name);
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      const sub = await syncDirIncremental(src, dest, ignoredDirs, pruneRemoved);
      fileCount += sub.fileCount;
      totalBytes += sub.totalBytes;
      copiedFiles += sub.copiedFiles;
      copiedBytes += sub.copiedBytes;
    } else if (entry.isFile()) {
      const srcStat = await fs.stat(src).catch(() => null);
      if (!srcStat) continue;

      const destStat = await fs.stat(dest).catch(() => null);
      const unchanged = await isIncrementalFileUnchanged(src, dest, srcStat, destStat);

      if (unchanged) {
        fileCount += 1;
        totalBytes += srcStat.size;
        continue;
      }

      const copied = await copyFileAtomicPreserveMtime(src, dest, srcStat);
      if (copied) {
        fileCount += 1;
        totalBytes += srcStat.size;
        copiedFiles += 1;
        copiedBytes += srcStat.size;
      }
    }
  }

  if (pruneRemoved) {
    const destEntries = await fs.readdir(destDir, { withFileTypes: true }).catch(() => []);
    for (const dEntry of destEntries) {
      if (dEntry.name === 'meta.json') continue;
      if (dEntry.name.endsWith('.sage-tmp') || dEntry.name.endsWith('.prism-tmp')) {
        await fs.unlink(path.join(destDir, dEntry.name)).catch(() => {});
        continue;
      }
      if (!liveNames.has(dEntry.name)) {
        await fs.rm(path.join(destDir, dEntry.name), { recursive: true, force: true }).catch(() => {});
      }
    }
  }

  return { fileCount, totalBytes, copiedFiles, copiedBytes };
}

async function isIncrementalFileUnchanged(
  srcPath: string,
  destPath: string,
  srcStat: { size: number; mtimeMs: number },
  destStat: { isFile(): boolean; size: number; mtimeMs: number } | null
): Promise<boolean> {
  if (!destStat || !destStat.isFile()) return false;
  if (destStat.size !== srcStat.size) return false;
  if (Math.abs(destStat.mtimeMs - srcStat.mtimeMs) >= 2) return false;

  // Guard against Windows coarse clock ticks where an in-place same-size edit occurs
  // within the same millisecond quantum as the previous sync on small config/DB files.
  if (srcStat.size <= 256 * 1024 && Math.abs(Date.now() - srcStat.mtimeMs) < 2000) {
    try {
      const [srcBuf, destBuf] = await Promise.all([
        fs.readFile(srcPath),
        fs.readFile(destPath)
      ]);
      return srcBuf.equals(destBuf);
    } catch {
      return false;
    }
  }

  return true;
}

async function syncNativeZaloIncremental(
  localHome: string,
  currentDir: string
): Promise<IncrementalSyncStats> {
  let fileCount = 0;
  let totalBytes = 0;
  let copiedFiles = 0;
  let copiedBytes = 0;

  const zaloDataSrc = path.join(localHome, 'AppData', 'Roaming', 'ZaloData');
  if (await pathExists(zaloDataSrc)) {
    const res = await syncDirIncremental(
      zaloDataSrc,
      path.join(currentDir, 'ZaloData'),
      NATIVE_ZALO_IGNORED_DIRS,
      true
    );
    fileCount += res.fileCount;
    totalBytes += res.totalBytes;
    copiedFiles += res.copiedFiles;
    copiedBytes += res.copiedBytes;
  }

  const zmetaSrc = path.join(localHome, 'AppData', 'Roaming', 'zmeta.json');
  const zmetaDest = path.join(currentDir, 'zmeta.json');
  if (await pathExists(zmetaSrc)) {
    const srcStat = await fs.stat(zmetaSrc).catch(() => null);
    if (srcStat) {
      const destStat = await fs.stat(zmetaDest).catch(() => null);
      const isUnchanged = await isIncrementalFileUnchanged(zmetaSrc, zmetaDest, srcStat, destStat);
      if (isUnchanged) {
        fileCount += 1;
        totalBytes += srcStat.size;
      } else if (await copyFileAtomicPreserveMtime(zmetaSrc, zmetaDest, srcStat)) {
        fileCount += 1;
        totalBytes += srcStat.size;
        copiedFiles += 1;
        copiedBytes += srcStat.size;
      }
    }
  }

  const zaloPcLocal = path.join(localHome, 'AppData', 'Local', 'ZaloPC');
  if (await pathExists(zaloPcLocal)) {
    const res = await syncDirIncremental(
      zaloPcLocal,
      path.join(currentDir, 'ZaloPC'),
      NATIVE_ZALO_IGNORED_DIRS,
      true
    );
    fileCount += res.fileCount;
    totalBytes += res.totalBytes;
    copiedFiles += res.copiedFiles;
    copiedBytes += res.copiedBytes;
  }

  return { fileCount, totalBytes, copiedFiles, copiedBytes };
}

async function copyFileAtomicPreserveMtime(
  src: string,
  dest: string,
  srcStat: { atime: Date; mtime: Date }
): Promise<boolean> {
  const tmpDest = `${dest}.${process.pid}.sage-tmp`;
  const copiedToTmp = await copyFileWithRetry(src, tmpDest);
  if (!copiedToTmp) {
    await fs.unlink(tmpDest).catch(() => {});
    return false;
  }
  await fs.utimes(tmpDest, srcStat.atime, srcStat.mtime).catch(() => {});
  try {
    await fs.rename(tmpDest, dest);
    return true;
  } catch {
    // SMB occasionally rejects atomic overwrite rename; fall back to direct copy
    await fs.unlink(tmpDest).catch(() => {});
    const directOk = await copyFileWithRetry(src, dest);
    if (directOk) {
      await fs.utimes(dest, srcStat.atime, srcStat.mtime).catch(() => {});
    }
    return directOk;
  }
}

async function copyNativeZaloFromVault(vaultDir: string, localHome: string): Promise<void> {
  const roamingDir = path.join(localHome, 'AppData', 'Roaming');
  const localDir = path.join(localHome, 'AppData', 'Local');
  await fs.mkdir(roamingDir, { recursive: true });
  await fs.mkdir(localDir, { recursive: true });

  const zaloDataSrc = path.join(vaultDir, 'ZaloData');
  if (await pathExists(zaloDataSrc)) {
    const zaloDataDest = path.join(roamingDir, 'ZaloData');
    await copyDirTolerant(zaloDataSrc, zaloDataDest, NATIVE_ZALO_IGNORED_DIRS);
    await assertTreeCopied(
      zaloDataSrc,
      zaloDataDest,
      NATIVE_ZALO_IGNORED_DIRS,
      isVolatileProfileFile
    );
  }

  const zmetaSrc = path.join(vaultDir, 'zmeta.json');
  if (await pathExists(zmetaSrc)) {
    await copyFileWithRetry(zmetaSrc, path.join(roamingDir, 'zmeta.json'));
  }

  const zaloPcSrc = path.join(vaultDir, 'ZaloPC');
  if (await pathExists(zaloPcSrc)) {
    await copyDirTolerant(zaloPcSrc, path.join(localDir, 'ZaloPC'), NATIVE_ZALO_IGNORED_DIRS);
  }
}

async function copyFileWithRetry(src: string, dest: string, attempts = 3): Promise<boolean> {
  for (let i = 0; i < attempts; i += 1) {
    try {
      await fs.copyFile(src, dest);
      return true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') {
        if (i < attempts - 1) {
          await new Promise((r) => setTimeout(r, 90 * (i + 1)));
          continue;
        }
        return false;
      }
      if (code === 'ENOENT') return false;
      throw err;
    }
  }
  return false;
}

async function safeMoveDirectory(src: string, dest: string): Promise<void> {
  try {
    await fs.rename(src, dest);
  } catch {
    // SMB shares occasionally refuse cross-handle rename if explorer/AV peeks at folder;
    // fall back to copy + remove cleanly.
    await copyDirTolerant(src, dest);
    await fs.rm(src, { recursive: true, force: true }).catch(() => {});
  }
}

async function directoryHasProfileData(dir: string): Promise<boolean> {
  for (const marker of ['IndexedDB', 'Local Storage', 'Network', 'Preferences', 'Cookies']) {
    if (await pathExists(path.join(dir, marker))) {
      return true;
    }
  }
  return false;
}

async function computeDirectorySize(dir: string): Promise<number> {
  const native = getRustNative();
  if (native) {
    return native.computeDirectorySizeNative(dir);
  }

  try {
    const stat = await fs.stat(dir);
    if (stat.isFile()) return stat.size;
    if (!stat.isDirectory()) return 0;

    let total = 0;
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += await computeDirectorySize(full);
      } else if (entry.isFile()) {
        const fileStat = await fs.stat(full).catch(() => null);
        if (fileStat) total += fileStat.size;
      }
    }
    return total;
  } catch {
    return 0;
  }
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const suffix = crypto.randomBytes(3).toString('hex');
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${suffix}.tmp`;
  const content = JSON.stringify(data, null, 2);
  try {
    await fs.writeFile(tmpPath, content, 'utf8');
    try {
      await fs.rename(tmpPath, filePath);
    } catch {
      // SMB occasionally rejects atomic overwrite rename; fall back to direct write
      await fs.unlink(tmpPath).catch(() => {});
      await fs.writeFile(filePath, content, 'utf8');
    }
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export function slugifyAccountName(name: string, fallbackId: string): string {
  const normalized = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return normalized ? `${normalized}_${fallbackId.slice(-6)}` : fallbackId;
}

function formatTimestampSlug(date: Date): string {
  return date
    .toISOString()
    .replace(/[:.]/g, '-')
    .replace('T', '_')
    .replace('Z', '');
}
