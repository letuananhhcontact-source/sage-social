import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  detectStuckZaloSyncConfirm,
  detectStuckZaloSyncConfirmAsync
} from '../src/main/services/nativeZaloManager';

function makeZlogRecord(timestampMs: number, symId: string): Buffer {
  const header = Buffer.alloc(11);
  header.writeBigUInt64BE(BigInt(timestampMs), 0);
  const magic = Buffer.from('OkQCpVF5', 'ascii');
  const payload = Buffer.from(`\x84b$1f${symId}b$2x`, 'latin1');
  return Buffer.concat([header, magic, payload]);
}

describe('detectStuckZaloSyncConfirm', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-zlog-test-'));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('returns false when zlog does not exist or waiting is below threshold', async () => {
    const zlog = path.join(tmpDir, 'render.zlog');
    expect(detectStuckZaloSyncConfirm(zlog, 1_798_286_500_000)).toBe(false);

    const waitTs = 1_798_286_494_819;
    await fs.writeFile(zlog, makeZlogRecord(waitTs, 'olyA7L'));
    // Only 10s elapsed -> still within normal phone tap time
    expect(detectStuckZaloSyncConfirm(zlog, waitTs + 10_000, 25_000)).toBe(false);
  });

  it('returns true when waiting_for_user_confirm exceeds threshold with no confirm or cancel', async () => {
    const zlog = path.join(tmpDir, 'render.zlog');
    const waitTs = 1_798_286_494_819;
    await fs.writeFile(zlog, makeZlogRecord(waitTs, 'olyA7L'));
    expect(detectStuckZaloSyncConfirm(zlog, waitTs + 30_000, 25_000)).toBe(true);
  });

  it('returns false once mobile confirmation (fv5OTm / gXv31i) or user cancel (8We4Jw) arrives', async () => {
    const zlog = path.join(tmpDir, 'render.zlog');
    const waitTs = 1_798_286_494_819;

    // Confirmed on mobile
    await fs.writeFile(
      zlog,
      Buffer.concat([makeZlogRecord(waitTs, 'olyA7L'), makeZlogRecord(waitTs + 45_000, 'fv5OTm')])
    );
    expect(detectStuckZaloSyncConfirm(zlog, waitTs + 60_000, 25_000)).toBe(false);

    // User canceled sync
    await fs.writeFile(
      zlog,
      Buffer.concat([makeZlogRecord(waitTs, 'olyA7L'), makeZlogRecord(waitTs + 40_000, '8We4Jw')])
    );
    expect(detectStuckZaloSyncConfirm(zlog, waitTs + 60_000, 25_000)).toBe(false);
  });

  it('ignores stale waiting markers older than 20 minutes', async () => {
    const zlog = path.join(tmpDir, 'render.zlog');
    const waitTs = 1_798_286_494_819;
    await fs.writeFile(zlog, makeZlogRecord(waitTs, 'olyA7L'));
    expect(detectStuckZaloSyncConfirm(zlog, waitTs + 25 * 60 * 1000, 25_000)).toBe(false);
  });

  it('detectStuckZaloSyncConfirmAsync matches sync behavior and reuses mtime/size cache', async () => {
    const zlog = path.join(tmpDir, 'render.zlog');
    const waitTs = 1_798_286_494_819;
    await fs.writeFile(zlog, makeZlogRecord(waitTs, 'olyA7L'));

    const first = await detectStuckZaloSyncConfirmAsync(zlog, null, waitTs + 10_000, 25_000);
    expect(first.stalled).toBe(false);
    expect(first.cache).not.toBeNull();

    // Same file (unchanged size/mtime), now past threshold -> uses cache without re-reading
    const second = await detectStuckZaloSyncConfirmAsync(
      zlog,
      first.cache,
      waitTs + 30_000,
      25_000
    );
    expect(second.stalled).toBe(true);
    expect(second.cache).toBe(first.cache);

    // Once resolved marker is appended (file grows), cache refreshes and clears stalled flag
    await fs.writeFile(
      zlog,
      Buffer.concat([makeZlogRecord(waitTs, 'olyA7L'), makeZlogRecord(waitTs + 45_000, 'fv5OTm')])
    );
    const third = await detectStuckZaloSyncConfirmAsync(
      zlog,
      second.cache,
      waitTs + 60_000,
      25_000
    );
    expect(third.stalled).toBe(false);
  });
});
