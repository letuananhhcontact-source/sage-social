import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertTreeCopied,
  listTree,
  mirrorTree,
  sumBytes,
  TransferCancelledError
} from '../src/main/services/dataTransfer';
import { toUncPath } from '../src/main/services/networkDrive';
import { describeSurface } from '../src/shared/surfaces';

let root: string;
let src: string;
let dest: string;

async function write(base: string, file: string, content: string): Promise<void> {
  const target = path.join(base, file);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
}

async function snapshot(base: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const file of await listTree(base)) {
    out[file.relPath.replace(/\\/g, '/')] = await fs.readFile(path.join(base, file.relPath), 'utf8');
  }
  return out;
}

const options = (): Parameters<typeof mirrorTree>[2] => ({
  signal: new AbortController().signal,
  retryDelayMs: 1
});

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-transfer-'));
  src = path.join(root, 'network');
  dest = path.join(root, 'local');
  await write(src, 'zalo/an/2026-07/ảnh 1.jpg', 'one');
  await write(src, 'zalo/an/2026-07/báo giá.pdf', 'two-two');
  await write(src, 'facebook/shop/a.txt', 'three');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('mirrorTree', () => {
  it('cleans up the partial file an earlier, interrupted copy left behind', async () => {
    await write(dest, `facebook/shop/a.txt.${os.hostname()}.sage-tmp`, 'thr');
    await mirrorTree(src, dest, options());
    expect(await fs.readdir(path.join(dest, 'facebook', 'shop'))).toEqual(['a.txt']);
  });

  it('copies every file and leaves the source untouched', async () => {
    const before = await snapshot(src);
    const result = await mirrorTree(src, dest, options());
    expect(await snapshot(dest)).toEqual(before);
    expect(await snapshot(src)).toEqual(before);
    expect(result.totalFiles).toBe(3);
    await expect(assertTreeCopied(src, dest)).resolves.toBeUndefined();
  });

  it('keeps a different file that already has the same name', async () => {
    await write(dest, 'facebook/shop/a.txt', 'my own different text');
    await mirrorTree(src, dest, options());
    const files = await snapshot(dest);
    expect(files['facebook/shop/a.txt']).toBe('my own different text');
    expect(files['facebook/shop/a (2).txt']).toBe('three');

    // Running it again must not pile up more copies.
    await mirrorTree(src, dest, options());
    expect(Object.keys(await snapshot(dest))).toHaveLength(4);
  });

  it('continues after a cancelled run', async () => {
    const abort = new AbortController();
    await expect(
      mirrorTree(src, dest, {
        ...options(),
        signal: abort.signal,
        concurrency: 1,
        onProgress: () => abort.abort()
      })
    ).rejects.toBeInstanceOf(TransferCancelledError);
    const leftovers = (await listTree(dest)).filter((f) => /\.tmp|\.part/.test(f.relPath));
    expect(leftovers).toEqual([]);
    await mirrorTree(src, dest, options());
    expect(sumBytes(await listTree(dest))).toBe(sumBytes(await listTree(src)));
  });

  it('notices a file that did not arrive', async () => {
    await mirrorTree(src, dest, options());
    await fs.rm(path.join(dest, 'facebook', 'shop', 'a.txt'));
    await expect(assertTreeCopied(src, dest)).rejects.toThrow();
  });
});

describe('toUncPath', () => {
  it('maps a drive-letter path to the share behind it', () => {
    expect(toUncPath('Z:\\PrismSocialVault', 'Z:\\', '\\\\BK\\Share')).toBe(
      '\\\\BK\\Share\\PrismSocialVault'
    );
    expect(toUncPath('Y:\\Vault', 'Z:\\', '\\\\BK\\Share')).toBeFalsy();
  });
});

describe('describeSurface', () => {
  it('follows calm page colours and ignores brand-coloured bars', () => {
    expect(describeSurface('rgb(255, 255, 255)', 'rgb(240, 242, 245)')).toEqual({
      surfaceTheme: 'light',
      surfaceColor: '#ffffff'
    });
    expect(describeSurface('rgb(37, 39, 40)', 'rgb(28, 28, 29)')).toEqual({
      surfaceTheme: 'dark',
      surfaceColor: '#252728'
    });
    expect(describeSurface('rgb(0, 90, 224)', 'rgb(246, 247, 249)')).toEqual({
      surfaceTheme: 'light',
      surfaceColor: '#f6f7f9'
    });
    expect(describeSurface('rgba(0, 0, 0, 0)', '')).toEqual({});
  });
});
