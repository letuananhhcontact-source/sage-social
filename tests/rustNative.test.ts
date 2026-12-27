import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRustNative, getRustNativeDiagnostics, isRustNativeLoaded } from '../src/main/services/rustNative';
import {
  isWindowAlive,
  isWindowMaximized,
  listWin32ProcessesByName
} from '../src/main/services/win32Window';

describe('Rust N-API Hybrid Core (sage-native)', () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-rust-native-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it('loads the compiled Rust N-API addon on Windows x64 and reports healthy engine info', () => {
    const diag = getRustNativeDiagnostics();
    expect(isRustNativeLoaded()).toBe(true);
    expect(diag.loaded).toBe(true);
    expect(diag.error).toBeNull();
    expect(diag.info?.engine).toBe('rust-napi');
    expect(diag.info?.win32Native).toBe(true);
    expect(diag.info?.vaultSyncNative).toBe(true);
    expect(diag.info?.workerThreads).toBeGreaterThanOrEqual(2);
  });

  it('enumerates real Windows processes with image path and command line via pure Rust Win32', () => {
    const nodeProcs = listWin32ProcessesByName('node.exe');
    expect(nodeProcs.length).toBeGreaterThan(0);
    const self = nodeProcs.find((p) => p.pid === process.pid);
    expect(self).toBeDefined();
    expect(self!.imagePath.toLowerCase()).toContain('node.exe');
    expect(self!.commandLine.length).toBeGreaterThan(0);

    // Invalid HWND must safely return false without crashing
    expect(isWindowAlive(0)).toBe(false);
    expect(isWindowAlive(999999999)).toBe(false);
    expect(isWindowMaximized(0)).toBe(false);
    expect(isWindowMaximized(999999999)).toBe(false);
  });

  it('performs multi-threaded incremental delta sync, rapid same-size edit detection, pruning, and directory sizing', async () => {
    const native = getRustNative()!;
    expect(native).not.toBeNull();

    const src = path.join(tmpRoot, 'src');
    const dest = path.join(tmpRoot, 'dest');
    await fs.mkdir(path.join(src, 'Database'), { recursive: true });
    await fs.mkdir(path.join(src, 'GPUCache'), { recursive: true });

    // Create 40 files to exercise the parallel rayon pool
    for (let i = 0; i < 40; i += 1) {
      await fs.writeFile(
        path.join(src, 'Database', `shard-${String(i).padStart(2, '0')}.ldb`),
        `chat-payload-${i}-data`,
        'utf8'
      );
    }
    await fs.writeFile(path.join(src, 'Database', 'LOCK'), '', 'utf8');
    await fs.writeFile(path.join(src, 'GPUCache', 'ignore.bin'), 'cache-junk', 'utf8');
    await fs.writeFile(path.join(src, 'config.json'), '{"v":"01"}', 'utf8');

    // Sync #1: copies 41 files (40 shards + config.json), skips LOCK & GPUCache
    const s1 = await native.syncDirIncrementalNative(src, dest, ['GPUCache'], true);
    expect(s1.fileCount).toBe(41);
    expect(s1.copiedFiles).toBe(41);
    await expect(fs.access(path.join(dest, 'GPUCache'))).rejects.toThrow();
    await expect(fs.access(path.join(dest, 'Database', 'LOCK'))).rejects.toThrow();

    // Write meta.json in dest root — pruning must NEVER delete meta.json
    await fs.writeFile(path.join(dest, 'meta.json'), '{"revision":1}', 'utf8');

    // Sync #2 with zero changes -> 0 files copied
    const s2 = await native.syncDirIncrementalNative(src, dest, ['GPUCache'], true);
    expect(s2.fileCount).toBe(41);
    expect(s2.copiedFiles).toBe(0);
    expect(await fs.readFile(path.join(dest, 'meta.json'), 'utf8')).toBe('{"revision":1}');

    // Rapid same-size in-place edit (<2s) MUST be detected and copied!
    await fs.writeFile(path.join(src, 'config.json'), '{"v":"02"}', 'utf8');
    // Delete one shard -> MUST be pruned on dest
    await fs.unlink(path.join(src, 'Database', 'shard-39.ldb'));

    const s3 = await native.syncDirIncrementalNative(src, dest, ['GPUCache'], true);
    expect(s3.fileCount).toBe(40);
    expect(s3.copiedFiles).toBe(1);
    expect(await fs.readFile(path.join(dest, 'config.json'), 'utf8')).toBe('{"v":"02"}');
    await expect(fs.access(path.join(dest, 'Database', 'shard-39.ldb'))).rejects.toThrow();

    // Parallel directory size matches exact copied bytes + meta.json
    const totalDestBytes = await native.computeDirectorySizeNative(dest);
    const metaSize = (await fs.stat(path.join(dest, 'meta.json'))).size;
    expect(totalDestBytes).toBe(s3.totalBytes + metaSize);
  });
});
