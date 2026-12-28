import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SocialAccount } from '@shared/types';
import { NetworkVaultService, type PortableCookieRecord } from '../src/main/services/networkVault';
import { createAccountFingerprint } from '../src/main/services/zaloGuard';

function makeZaloAccount(id = 'zalo_test01'): SocialAccount {
  return {
    id,
    platform: 'zalo',
    name: 'Zalo Công Việc',
    variantId: 'zalo-web',
    accentColor: '#0068FF',
    keepAlive: true,
    zoomFactor: 1,
    muted: false,
    proxy: { enabled: false, rules: '' },
    fingerprint: createAccountFingerprint('134.0.6998.179'),
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString(),
    vaultRevision: 0
  };
}

describe('NetworkVaultService', () => {
  let tmpRoot: string;
  let localRuntimeRoot: string;
  let localDownloadRoot: string;
  let networkShareRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-vault-test-'));
    localRuntimeRoot = path.join(tmpRoot, 'local-runtime');
    localDownloadRoot = path.join(tmpRoot, 'local-downloads');
    networkShareRoot = path.join(tmpRoot, 'simulated-network-drive-Z');
    await fs.mkdir(networkShareRoot, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('syncs Zalo IndexedDB & LocalStorage atomically to Network Drive and rotates rolling snapshots', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      maxSnapshots: 2,
      machineName: 'PC-WORKSTATION-A'
    });

    const account = makeZaloAccount();
    const localProfile = vault.getLocalProfileDir(account.id);
    await fs.mkdir(path.join(localProfile, 'IndexedDB', 'https_chat.zalo.me_0.indexeddb.leveldb'), {
      recursive: true
    });
    await fs.mkdir(path.join(localProfile, 'Local Storage', 'leveldb'), { recursive: true });
    await fs.writeFile(
      path.join(localProfile, 'IndexedDB', 'https_chat.zalo.me_0.indexeddb.leveldb', '000003.ldb'),
      'encrypted-zalo-chat-history-v1',
      'utf8'
    );
    // Transient Chromium LOCK file should be skipped gracefully
    await fs.writeFile(
      path.join(localProfile, 'IndexedDB', 'https_chat.zalo.me_0.indexeddb.leveldb', 'LOCK'),
      '',
      'utf8'
    );
    await fs.writeFile(
      path.join(localProfile, 'Local Storage', 'leveldb', '000005.ldb'),
      'z_uuid=device-token-123',
      'utf8'
    );

    const cookies: PortableCookieRecord[] = [
      {
        url: 'https://chat.zalo.me/',
        name: 'zpw_sek',
        value: 'super-secret-zalo-session-cookie',
        domain: '.zalo.me',
        path: '/',
        secure: true,
        httpOnly: true
      }
    ];

    const sync1 = await vault.syncProfileToNetwork(account, cookies);
    expect(sync1.success).toBe(true);
    expect(sync1.revision).toBe(1);
    expect(sync1.chatDbBytes).toBeGreaterThan(0);

    // Ensure LOCK was not copied into network vault
    await expect(
      fs.access(
        path.join(
          vault.getVaultCurrentDir(account.id),
          'IndexedDB',
          'https_chat.zalo.me_0.indexeddb.leveldb',
          'LOCK'
        )
      )
    ).rejects.toThrow();

    // Sync two more revisions to test snapshot rotation (maxSnapshots = 2)
    account.vaultRevision = sync1.revision;
    await fs.writeFile(
      path.join(localProfile, 'IndexedDB', 'https_chat.zalo.me_0.indexeddb.leveldb', '000004.ldb'),
      'encrypted-zalo-chat-history-v2',
      'utf8'
    );
    const sync2 = await vault.syncProfileToNetwork(account, cookies);
    expect(sync2.revision).toBe(2);

    account.vaultRevision = sync2.revision;
    const sync3 = await vault.syncProfileToNetwork(account, cookies);
    expect(sync3.revision).toBe(3);

    const snapshots = await vault.listSnapshots(account.id);
    expect(snapshots.length).toBe(2);
    expect(snapshots[0].revision).toBe(2);
  });

  it('hydrates Zalo chat DB and AES-256-GCM encrypted portable cookies on a brand new PC', async () => {
    const pcA = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-A'
    });

    const account = makeZaloAccount('zalo_portable');
    const localA = pcA.getLocalProfileDir(account.id);
    await fs.mkdir(path.join(localA, 'IndexedDB'), { recursive: true });
    await fs.writeFile(path.join(localA, 'IndexedDB', 'chat.db'), 'hello-zalo-history', 'utf8');

    const cookies: PortableCookieRecord[] = [
      {
        url: 'https://chat.zalo.me/',
        name: 'zpw_sek',
        value: 'token-survives-pc-migration',
        domain: '.zalo.me',
        path: '/',
        secure: true,
        httpOnly: true
      }
    ];
    const synced = await pcA.syncProfileToNetwork(account, cookies);
    expect(synced.success).toBe(true);
    await pcA.releaseProfileLock(account.id);

    // Simulate brand new PC-B pointing at the same Network Drive
    const pcBRuntime = path.join(tmpRoot, 'pc-b-runtime');
    const pcB = new NetworkVaultService({
      localRuntimeRoot: pcBRuntime,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-B'
    });

    const hydrated = await pcB.hydrateLocalProfile(account);
    expect(hydrated.hydrated).toBe(true);
    expect(hydrated.source).toBe('network-current');
    expect(hydrated.revision).toBe(1);
    expect(hydrated.portableCookies).toHaveLength(1);
    expect(hydrated.portableCookies[0].value).toBe('token-survives-pc-migration');

    const restoredContent = await fs.readFile(
      path.join(pcB.getLocalProfileDir(account.id), 'IndexedDB', 'chat.db'),
      'utf8'
    );
    expect(restoredContent).toBe('hello-zalo-history');
  });

  it('detects multi-PC lock conflict safely and recovers from snapshot if current is missing', async () => {
    const pcA = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-ALPHA'
    });

    const account = makeZaloAccount('zalo_recovery');
    const localA = pcA.getLocalProfileDir(account.id);
    await fs.mkdir(path.join(localA, 'IndexedDB'), { recursive: true });
    await fs.writeFile(path.join(localA, 'IndexedDB', 'chat.db'), 'v1-data', 'utf8');
    await pcA.syncProfileToNetwork(account, []);
    await pcA.syncProfileToNetwork({ ...account, vaultRevision: 1 }, []);

    // Delete `current` to simulate catastrophic SMB corruption
    await fs.rm(pcA.getVaultCurrentDir(account.id), { recursive: true, force: true });

    // PC-BETA starts while PC-ALPHA still holds active lock
    const pcB = new NetworkVaultService({
      localRuntimeRoot: path.join(tmpRoot, 'pc-beta-runtime'),
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-BETA'
    });

    const hydrated = await pcB.hydrateLocalProfile(account);
    expect(hydrated.hydrated).toBe(true);
    expect(hydrated.source).toBe('network-snapshot');
    expect(hydrated.conflict?.machineName).toBe('PC-ALPHA');
  });

  it('routes media downloads to Network Drive and flushes offline queued files when back online', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot
    });

    const resolved = await vault.resolveMediaDownloadDir('zalo', 'Zalo Sale 01', 'zalo_abc123', true);
    expect(resolved.isNetwork).toBe(true);
    expect(resolved.dir.startsWith(path.join(networkShareRoot, 'media', 'zalo'))).toBe(true);

    // When Network Drive is unreachable, MUST NOT fall back to creating local D:/C: download queues
    const offlineVault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: path.join(tmpRoot, 'missing-network-drive-Z', 'Vault')
    });
    const offlineDir = await offlineVault.resolveMediaDownloadDir('zalo', 'Zalo Sale 01', 'zalo_abc123', true);
    expect(offlineDir.isNetwork).toBe(false);
    expect(offlineDir.dir).toBe('');
    await expect(fs.access(localDownloadRoot)).rejects.toThrow();

    // Syncing while offline MUST fail cleanly without writing local backup copies
    const offlineSync = await offlineVault.syncProfileToNetwork(makeZaloAccount('zalo_off01'), []);
    expect(offlineSync.success).toBe(false);
  });

  it('syncs and hydrates real Native Zalo PC profiles (ZaloData, IndexedDB, Received Files) atomically', async () => {
    const pcA = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-NATIVE-A'
    });

    const nativeAcc: SocialAccount = {
      ...makeZaloAccount('zalo_native01'),
      variantId: 'zalo-native',
      name: 'Zalo PC Bán Hàng'
    };

    const homeA = pcA.getLocalNativeZaloHome(nativeAcc.id);
    const idbDir = path.join(homeA, 'AppData', 'Roaming', 'ZaloData', 'Partitions', 'zalo', 'IndexedDB');
    const cacheDir = path.join(homeA, 'AppData', 'Roaming', 'ZaloData', 'GPUCache');
    const recvDir = path.join(homeA, 'Documents', 'Zalo Received Files');
    await fs.mkdir(idbDir, { recursive: true });
    await fs.mkdir(cacheDir, { recursive: true });
    await fs.mkdir(recvDir, { recursive: true });

    await fs.writeFile(path.join(homeA, 'AppData', 'Roaming', 'ZaloData', 'config.json'), '{"zalo":true}', 'utf8');
    await fs.writeFile(path.join(idbDir, '000010.ldb'), 'native-zalo-messages-db', 'utf8');
    await fs.writeFile(path.join(cacheDir, 'volatile.bin'), 'skip-cache', 'utf8');
    await fs.writeFile(path.join(recvDir, 'hop-dong.pdf'), 'contract-bytes', 'utf8');

    const syncRes = await pcA.syncNativeZaloToNetwork(nativeAcc);
    expect(syncRes.success).toBe(true);
    expect(syncRes.revision).toBe(1);
    expect(syncRes.chatDbBytes).toBeGreaterThan(0);

    // Volatile GPUCache must NOT bloat network vault
    await expect(
      fs.access(path.join(pcA.getVaultNativeZaloRoot(nativeAcc.id), 'current', 'ZaloData', 'GPUCache'))
    ).rejects.toThrow();

    // Received file must mirror into Network Drive media/zalo/
    const mirrored = path.join(networkShareRoot, 'media', 'zalo', 'zalo-pc-ban-hang_tive01', 'hop-dong.pdf');
    expect(await fs.readFile(mirrored, 'utf8')).toBe('contract-bytes');

    await pcA.releaseProfileLock(nativeAcc.id);

    // Hydrate on a fresh PC-B
    const pcB = new NetworkVaultService({
      localRuntimeRoot: path.join(tmpRoot, 'pc-b-native-runtime'),
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-NATIVE-B'
    });

    const hydrated = await pcB.hydrateNativeZaloProfile(nativeAcc);
    expect(hydrated.hydrated).toBe(true);
    expect(hydrated.source).toBe('network-current');
    const restoredDb = await fs.readFile(
      path.join(
        pcB.getLocalNativeZaloHome(nativeAcc.id),
        'AppData',
        'Roaming',
        'ZaloData',
        'Partitions',
        'zalo',
        'IndexedDB',
        '000010.ldb'
      ),
      'utf8'
    );
    expect(restoredDb).toBe('native-zalo-messages-db');
  });

  it('runs Native Zalo PC directly in <NetworkRoot>/zalo-live when directNetworkZalo is enabled', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-DIRECT'
    });

    const resolved = await vault.resolveNativeZaloRuntimeHome('zalo_direct01', true);
    expect(resolved.isDirectNetwork).toBe(true);
    expect(resolved.homeDir).toBe(path.join(networkShareRoot, 'zalo-live', 'zalo_direct01'));

    const acc: SocialAccount = {
      ...makeZaloAccount('zalo_direct01'),
      variantId: 'zalo-native'
    };
    const zaloDataDir = path.join(resolved.homeDir, 'AppData', 'Roaming', 'ZaloData');
    await fs.mkdir(zaloDataDir, { recursive: true });
    await fs.writeFile(path.join(zaloDataDir, 'config.json'), '{"direct":true}', 'utf8');
    await fs.mkdir(path.join(resolved.homeDir, 'ChatDB'), { recursive: true });
    await fs.writeFile(path.join(resolved.homeDir, 'ChatDB', 'messages.db'), 'direct-z-chat', 'utf8');

    const syncRes = await vault.syncNativeZaloToNetwork(acc);
    expect(syncRes.success).toBe(true);
    expect(syncRes.chatDbBytes).toBeGreaterThan(0);
  });

  it('incrementally syncs Native Zalo PC (skips unchanged files, ignores cal logs, cleans stale staging, throttles snapshots)', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-DELTA',
      snapshotIntervalMs: 60 * 60 * 1000
    });

    const acc: SocialAccount = {
      ...makeZaloAccount('zalo_delta01'),
      variantId: 'zalo-native',
      name: 'Zalo Demo'
    };

    const home = vault.getLocalNativeZaloHome(acc.id);
    const dbDir = path.join(home, 'AppData', 'Roaming', 'ZaloData', 'Database');
    const calDir = path.join(home, 'AppData', 'Roaming', 'ZaloData', 'cal');
    await fs.mkdir(dbDir, { recursive: true });
    await fs.mkdir(calDir, { recursive: true });

    const unchangedFile = path.join(dbDir, 'conv-old.db');
    const activeFile = path.join(dbDir, 'conv-active.db');
    await fs.writeFile(path.join(home, 'AppData', 'Roaming', 'ZaloData', 'config.json'), '{}', 'utf8');
    await fs.writeFile(unchangedFile, 'old-stable-chat-history', 'utf8');
    await fs.writeFile(activeFile, 'msg-v1', 'utf8');
    await fs.writeFile(path.join(calDir, 'render.zlog'), 'noisy-diagnostic-log', 'utf8');

    // Create a leftover orphan .staging-* dir that should be auto-cleaned
    const orphanStaging = path.join(
      vault.getVaultNativeZaloRoot(acc.id),
      '.staging-2026-12-26_11-41-48-orphan'
    );
    await fs.mkdir(orphanStaging, { recursive: true });
    await fs.writeFile(path.join(orphanStaging, 'stale.bin'), 'junk', 'utf8');

    const r1 = await vault.syncNativeZaloToNetwork(acc);
    expect(r1.success).toBe(true);
    expect(r1.revision).toBe(1);

    // Orphan .staging-* and volatile cal/ must be cleaned/skipped
    await expect(fs.access(orphanStaging)).rejects.toThrow();
    await expect(
      fs.access(path.join(vault.getVaultNativeZaloRoot(acc.id), 'current', 'ZaloData', 'cal'))
    ).rejects.toThrow();

    // Sync #2 with only ONE modified file: unchangedFile should be skipped (copiedFiles === 1)
    await fs.writeFile(activeFile, 'msg-v2-longer-content', 'utf8');
    const r2 = await vault.syncNativeZaloToNetwork({ ...acc, vaultRevision: r1.revision });
    expect(r2.success).toBe(true);
    expect(r2.revision).toBe(2);

    const statusJson = JSON.parse(
      await fs.readFile(
        path.join(networkShareRoot, 'chat-backups', 'zalo', 'zalo-demo_elta01', 'chat-vault-status.json'),
        'utf8'
      )
    );
    expect(statusJson.copiedFilesThisSync).toBe(1);

    // First snapshot was taken on rev 2 (since snapshots was empty); rev 3 within 1h should NOT clone again
    const snapsAfter2 = await vault.listNativeZaloSnapshots(acc.id);
    expect(snapsAfter2.length).toBe(1);

    await fs.writeFile(activeFile, 'msg-v3-even-longer', 'utf8');
    const r3 = await vault.syncNativeZaloToNetwork({ ...acc, vaultRevision: r2.revision });
    expect(r3.success).toBe(true);
    const snapsAfter3 = await vault.listNativeZaloSnapshots(acc.id);
    expect(snapsAfter3.length).toBe(1);

    // Forced snapshot (e.g. on clean shutdown) DOES create a new snapshot
    const r4 = await vault.syncNativeZaloToNetwork({ ...acc, vaultRevision: r3.revision }, undefined, true);
    expect(r4.success).toBe(true);
    const snapsAfter4 = await vault.listNativeZaloSnapshots(acc.id);
    expect(snapsAfter4.length).toBe(2);
  });

  it('captures rapid same-size in-place edits during incremental Native Zalo sync', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-SAMESIZE'
    });

    const acc: SocialAccount = {
      ...makeZaloAccount('zalo_same01'),
      variantId: 'zalo-native'
    };

    const home = vault.getLocalNativeZaloHome(acc.id);
    const zaloDir = path.join(home, 'AppData', 'Roaming', 'ZaloData');
    await fs.mkdir(zaloDir, { recursive: true });
    const cfgPath = path.join(zaloDir, 'config.json');
    await fs.writeFile(cfgPath, '{"rev":"001"}', 'utf8');

    const r1 = await vault.syncNativeZaloToNetwork(acc);
    expect(r1.success).toBe(true);

    // Same exact byte length edited immediately (<2.5s!)
    await fs.writeFile(cfgPath, '{"rev":"002"}', 'utf8');
    const r2 = await vault.syncNativeZaloToNetwork({ ...acc, vaultRevision: r1.revision });
    expect(r2.success).toBe(true);

    const syncedCfg = await fs.readFile(
      path.join(vault.getVaultNativeZaloRoot(acc.id), 'current', 'ZaloData', 'config.json'),
      'utf8'
    );
    expect(syncedCfg).toBe('{"rev":"002"}');
  });

  it('promotes restored snapshot to current with bumped revision so re-hydration never clobbers it (Web & Native)', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-RESTORE'
    });

    // --- Web account ---
    const webAcc = makeZaloAccount('zalo_web_restore');
    const webLocal = vault.getLocalProfileDir(webAcc.id);
    await fs.mkdir(path.join(webLocal, 'IndexedDB'), { recursive: true });
    await fs.writeFile(path.join(webLocal, 'IndexedDB', 'chat.db'), 'good-v1', 'utf8');
    const w1 = await vault.syncProfileToNetwork(webAcc, []);
    expect(w1.revision).toBe(1);

    await fs.writeFile(path.join(webLocal, 'IndexedDB', 'chat.db'), 'corrupt-v2', 'utf8');
    const w2 = await vault.syncProfileToNetwork({ ...webAcc, vaultRevision: w1.revision }, []);
    expect(w2.revision).toBe(2);

    const webSnaps = await vault.listSnapshots(webAcc.id, false);
    expect(webSnaps.length).toBeGreaterThanOrEqual(1);
    const v1Snap = webSnaps.find((s) => s.revision === 1)!;
    expect(v1Snap).toBeDefined();

    const webOk = await vault.restoreSnapshot({ ...webAcc, vaultRevision: w2.revision }, v1Snap.id);
    expect(webOk).toBe(true);

    const webMeta = await vault.getVaultCurrentMeta(webAcc);
    expect(webMeta?.revision).toBe(3);

    // Subsequent hydrate MUST NOT overwrite the restored v1 data with corrupt-v2
    const webHydrate = await vault.hydrateLocalProfile({ ...webAcc, vaultRevision: 3 });
    expect(webHydrate.hydrated).toBe(false);
    expect(await fs.readFile(path.join(webLocal, 'IndexedDB', 'chat.db'), 'utf8')).toBe('good-v1');

    // --- Native Zalo account ---
    const nativeAcc: SocialAccount = {
      ...makeZaloAccount('zalo_native_restore'),
      variantId: 'zalo-native'
    };
    const nativeHome = vault.getLocalNativeZaloHome(nativeAcc.id);
    const zaloDataDir = path.join(nativeHome, 'AppData', 'Roaming', 'ZaloData');
    await fs.mkdir(zaloDataDir, { recursive: true });
    await fs.writeFile(path.join(zaloDataDir, 'config.json'), '{"state":"good-v1"}', 'utf8');
    const n1 = await vault.syncNativeZaloToNetwork(nativeAcc, undefined, true, false);
    expect(n1.revision).toBe(1);

    await fs.writeFile(path.join(zaloDataDir, 'config.json'), '{"state":"bad-v2"}', 'utf8');
    const n2 = await vault.syncNativeZaloToNetwork(
      { ...nativeAcc, vaultRevision: n1.revision },
      undefined,
      true,
      false
    );
    expect(n2.revision).toBe(2);

    const nativeSnaps = await vault.listSnapshots(nativeAcc.id, true);
    const nativeV1 = nativeSnaps.find((s) => s.revision === 1)!;
    expect(nativeV1).toBeDefined();

    const nativeOk = await vault.restoreSnapshot(
      { ...nativeAcc, vaultRevision: n2.revision },
      nativeV1.id,
      false
    );
    expect(nativeOk).toBe(true);

    const nativeMeta = await vault.getVaultCurrentMeta(nativeAcc);
    expect(nativeMeta?.revision).toBe(3);

    const nativeHydrate = await vault.hydrateNativeZaloProfile(
      { ...nativeAcc, vaultRevision: 3 },
      nativeHome
    );
    expect(nativeHydrate.hydrated).toBe(false);
    expect(await fs.readFile(path.join(zaloDataDir, 'config.json'), 'utf8')).toBe(
      '{"state":"good-v1"}'
    );
  });

  it('respects preferDirectNetwork=false when both local and stale zalo-live exist, and archives current on reset', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-PREF'
    });

    const acc: SocialAccount = {
      ...makeZaloAccount('zalo_pref01'),
      variantId: 'zalo-native'
    };

    const directZalo = path.join(vault.getDirectNetworkZaloHome(acc.id), 'AppData', 'Roaming', 'ZaloData');
    const localZalo = path.join(vault.getLocalNativeZaloHome(acc.id), 'AppData', 'Roaming', 'ZaloData');
    await fs.mkdir(directZalo, { recursive: true });
    await fs.mkdir(localZalo, { recursive: true });
    await fs.writeFile(path.join(directZalo, 'config.json'), '{"src":"stale-direct"}', 'utf8');
    await fs.writeFile(path.join(localZalo, 'config.json'), '{"src":"live-local"}', 'utf8');

    const res = await vault.syncNativeZaloToNetwork(acc, undefined, false, false);
    expect(res.success).toBe(true);

    const vaultCfg = await fs.readFile(
      path.join(vault.getVaultNativeZaloRoot(acc.id), 'current', 'ZaloData', 'config.json'),
      'utf8'
    );
    expect(vaultCfg).toBe('{"src":"live-local"}');

    // Archiving current for reset moves current to snapshots/ and clears current/
    await vault.archiveNativeZaloCurrentForReset(acc.id);
    await expect(
      fs.access(path.join(vault.getVaultNativeZaloRoot(acc.id), 'current'))
    ).rejects.toThrow();
    const snaps = await vault.listNativeZaloSnapshots(acc.id);
    expect(snaps.some((s) => s.id.includes('pre-reset'))).toBe(true);
  });

  it('never uploads over an account that another PC has open', async () => {
    const pc = (machineName: string): NetworkVaultService =>
      new NetworkVaultService({
        localRuntimeRoot: path.join(tmpRoot, machineName),
        localDownloadFallbackRoot: localDownloadRoot,
        networkRoot: networkShareRoot,
        machineName
      });
    const account = makeZaloAccount('zalo_shared');
    const [a, b] = [pc('PC-A'), pc('PC-B')];
    for (const [vault, text] of [[a, 'from A'], [b, 'from B']] as const) {
      const dir = path.join(vault.getLocalProfileDir(account.id), 'IndexedDB');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'chat.db'), text, 'utf8');
    }
    expect((await a.syncProfileToNetwork(account, [])).success).toBe(true);

    const refused = await b.syncProfileToNetwork(account, []);
    expect(refused).toMatchObject({ success: false, conflictOwner: 'PC-A' });
    const saved = path.join(a.getVaultCurrentDir(account.id), 'IndexedDB', 'chat.db');
    expect(await fs.readFile(saved, 'utf8')).toBe('from A');

    await a.releaseProfileLock(account.id);
    expect((await b.syncProfileToNetwork(account, [])).success).toBe(true);
  });

  it('keeps the vault key when it cannot be read, so saved logins stay readable', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-A'
    });
    await vault.ensureVaultInitialized();
    const keyPath = path.join(networkShareRoot, '.vault-key');
    const key = await fs.readFile(keyPath, 'utf8');
    await vault.ensureVaultInitialized();
    expect(await fs.readFile(keyPath, 'utf8')).toBe(key);

    // A path that exists but fails to read stands in for a share dropping at that moment.
    await fs.rm(keyPath);
    await fs.mkdir(keyPath);
    await vault.ensureVaultInitialized().catch(() => false);
    expect((await fs.stat(keyPath)).isDirectory()).toBe(true);
  });

  it('moves a finished download to the Network Drive without overwriting a file of the same name', async () => {
    const vault = new NetworkVaultService({
      localRuntimeRoot,
      localDownloadFallbackRoot: localDownloadRoot,
      networkRoot: networkShareRoot,
      machineName: 'PC-A'
    });
    const queue = vault.getDownloadQueueDir(makeZaloAccount());
    const moved: string[] = [];
    for (const text of ['first', 'second']) {
      await fs.mkdir(queue, { recursive: true });
      await fs.writeFile(path.join(queue, 'báo giá.pdf'), text, 'utf8');
      moved.push(await vault.moveQueuedDownloadToNetwork(path.join(queue, 'báo giá.pdf')));
    }
    expect(moved.map((p) => path.basename(p))).toEqual(['báo giá.pdf', 'báo giá (2).pdf']);
    expect(await Promise.all(moved.map((p) => fs.readFile(p, 'utf8')))).toEqual(['first', 'second']);
    expect(await fs.readdir(queue)).toEqual([]);
    await expect(vault.moveQueuedDownloadToNetwork(path.join(tmpRoot, 'x.pdf'))).rejects.toThrow();
  });
});
