import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  betterSize,
  buildAvatarProbe,
  findOwnMetaPicture,
  isPictureLink,
  pictureKey,
  sniffImageType
} from '../src/main/services/avatarProbe';
import { readZaloAvatarUrl } from '../src/main/services/zaloAvatar';

const ME = '100011112222';
const esc = (url: string): string => url.replace(/\//g, '\\/');
const MINE = 'https://scontent.fsgn5-1.fna.fbcdn.net/v/t39/me.jpg?stp=s80&oh=abc';
const FRIEND = 'https://scontent.fsgn5-1.fna.fbcdn.net/v/t39/friend.jpg?stp=s80&oh=def';

describe('findOwnMetaPicture', () => {
  it('reads the picture stored with the signed-in user', () => {
    const page = `{"actor":{"__typename":"User","id":"${ME}","name":"A","profile_picture":{"uri":"${esc(MINE)}"}}}`;
    expect(findOwnMetaPicture(page, ME)).toBe(MINE);
    const reversed = `{"viewer":{"profile_pic_url":"${esc(MINE)}","username":"a","id":"${ME}"}}`;
    expect(findOwnMetaPicture(reversed, ME)).toBe(MINE);
  });

  it("never takes a neighbour's picture", () => {
    const list =
      `[{"id":"${ME}","name":"A"},{"id":"100099998888","profile_picture":{"uri":"${esc(FRIEND)}"}},` +
      `{"profile_picture":{"uri":"${esc(FRIEND)}"},"id":"100099998888"},{"id":"${ME}"}]`;
    expect(findOwnMetaPicture(list, ME)).toBeNull();
    // A longer number that merely starts the same is another person.
    expect(
      findOwnMetaPicture(`{"id":"${ME}7","profile_picture":{"uri":"${esc(FRIEND)}"}}`, ME)
    ).toBeNull();
  });
});

describe('picture links', () => {
  it('accepts only links from where the platform keeps profile pictures', () => {
    expect(isPictureLink('facebook', MINE)).toBe(true);
    expect(isPictureLink('facebook', 'https://fbcdn.net.evil.com/me.jpg')).toBe(false);
    expect(isPictureLink('x', 'https://pbs.twimg.com/media/post.jpg')).toBe(false);
    expect(isPictureLink('zalo', 'https://s160-26-ava-talk.zadn.vn/2/a/b/1/160/hash.jpg')).toBe(true);
    expect(isPictureLink('zalo', 'https://s160-ava-talk.zadn.vn/default')).toBe(false);
    expect(isPictureLink('telegram', 'data:image/jpeg;base64,AAAA')).toBe(true);
    expect(isPictureLink('web', 'javascript:alert(1)')).toBe(false);
    expect(isPictureLink('web', null)).toBe(false);
  });

  it('keeps the same key when only the signature or server changes', () => {
    const later = MINE.replace('fsgn5-1', 'fhan4-2').replace('oh=abc', 'oh=zzz');
    expect(pictureKey('facebook', later)).toBe(pictureKey('facebook', MINE));
    expect(pictureKey('facebook', FRIEND)).not.toBe(pictureKey('facebook', MINE));
  });

  it('asks X and Discord for a sharper picture', () => {
    expect(betterSize('x', 'https://pbs.twimg.com/profile_images/1/abc_normal.jpg')).toBe(
      'https://pbs.twimg.com/profile_images/1/abc_200x200.jpg'
    );
    expect(betterSize('discord', 'https://cdn.discordapp.com/avatars/1/a_b.gif?size=32')).toBe(
      'https://cdn.discordapp.com/avatars/1/a_b.webp?size=128'
    );
  });

  it('tells pictures from other content by their bytes', () => {
    const pad = (text: string): Buffer => Buffer.from(text.padEnd(32, ' '), 'latin1');
    expect(sniffImageType(pad('\xff\xd8\xff\xe0'))).toBe('image/jpeg');
    expect(sniffImageType(pad('RIFF\x00\x00\x00\x00WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(pad('\x00\x00\x00\x1cftypavif'))).toBe('image/avif');
    expect(sniffImageType(pad('\x00\x00\x01\x00\x01\x00'))).toBe('image/x-icon');
    expect(sniffImageType(pad('<svg xmlns="x"></svg>'))).toBe('image/svg+xml');
    expect(sniffImageType(pad('<!doctype html><svg>'))).toBeNull();
  });
});

describe('readZaloAvatarUrl', () => {
  let home: string;
  let dbDir: string;
  const link = (name: string): string => `https://s160-26-ava-talk.zadn.vn/2/a/b/1/160/${name}.jpg`;

  const cache = (rows: Record<string, unknown>): void => {
    const db = new DatabaseSync(path.join(dbDir, 'Storage.db'));
    db.exec('CREATE TABLE IF NOT EXISTS "info-cache" (key TEXT PRIMARY KEY, val TEXT)');
    for (const [key, val] of Object.entries(rows)) {
      db.prepare('INSERT OR REPLACE INTO "info-cache" VALUES (?, ?)').run(key, JSON.stringify(val));
    }
    db.close();
  };
  const userFolder = async (id: string, usedAt: number): Promise<void> => {
    await fs.mkdir(path.join(dbDir, id), { recursive: true });
    const file = path.join(dbDir, id, 'Sync.db');
    await fs.writeFile(file, 'x');
    await fs.utimes(file, usedAt, usedAt);
  };

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-avatar-test-'));
    dbDir = path.join(home, 'AppData', 'Roaming', 'ZaloData', 'Database', '_production');
    await fs.mkdir(dbDir, { recursive: true });
  });
  afterEach(() => fs.rm(home, { recursive: true, force: true }));

  it('returns the picture of the user who used Zalo last, not of a contact', async () => {
    await userFolder('111111111111111111', 1_000);
    await userFolder('222222222222222222', 2_000);
    cache({
      '0_111111111111111111': { avatar: link('before'), zName: 'A' },
      '0_222222222222222222': { avatar: link('now'), zName: 'B' },
      '0_333333333333333333': { avatar: link('contact'), zName: 'C' }
    });
    expect(await readZaloAvatarUrl(home)).toBe(link('now'));
  });

  it('sees changes Zalo has not folded into its database yet', async () => {
    await userFolder('111111111111111111', 1_000);
    cache({ '0_111111111111111111': { avatar: link('old') } });
    const live = new DatabaseSync(path.join(dbDir, 'Storage.db'));
    live.exec('PRAGMA journal_mode=WAL');
    live
      .prepare('UPDATE "info-cache" SET val = ?')
      .run(JSON.stringify({ avatar: link('new') }));
    expect(await readZaloAvatarUrl(home)).toBe(link('new'));
    live.close();
  });

  it('gives nothing before sign-in, for the placeholder picture or a foreign link', async () => {
    expect(await readZaloAvatarUrl(home)).toBeNull();
    await userFolder('111111111111111111', 1_000);
    expect(await readZaloAvatarUrl(home)).toBeNull();
    cache({ '0_111111111111111111': { avatar: 'https://s160-ava-talk.zadn.vn/default' } });
    expect(await readZaloAvatarUrl(home)).toBeNull();
    cache({ '0_111111111111111111': { avatar: 'https://example.com/a.jpg' } });
    expect(await readZaloAvatarUrl(home)).toBeNull();
  });
});

describe('own WhatsApp picture', () => {
  const PICTURE = 'https://pps.whatsapp.net/v/t61/me.jpg?oe=1';
  type Records = Record<string, { eurl?: string; previewEurl?: string }>;

  /** Runs the page script against a small stand-in for the page's storage. */
  function run(storage: Record<string, string>, pictures: Records | null): Promise<string | null> {
    const request = (result: unknown): object => {
      const pending = { result, onsuccess: () => {} };
      queueMicrotask(() => pending.onsuccess());
      return pending;
    };
    const indexedDB = {
      databases: async () => (pictures ? [{ name: 'model-storage' }] : []),
      open: () =>
        request({
          close: () => {},
          transaction: () => ({ objectStore: () => ({ get: (id: string) => request(pictures![id]) }) })
        })
    };
    return new Function('localStorage', 'indexedDB', 'document', `return ${buildAvatarProbe('whatsapp', '')}`)(
      { getItem: (key: string) => storage[key] ?? null },
      indexedDB,
      { querySelectorAll: () => [] }
    ) as Promise<string | null>;
  }

  it('finds the signed-in number, under either of its two ids', async () => {
    const friend = { '999@lid': { eurl: PICTURE.replace('me', 'friend') } };
    expect(await run({ WALid: '"123:7@lid"' }, { ...friend, '123@lid': { eurl: PICTURE } })).toBe(PICTURE);
    expect(
      await run({ 'last-wid-md': '"8490:7@c.us"' }, { ...friend, '8490@c.us': { previewEurl: PICTURE } })
    ).toBe(PICTURE);
  });

  it("returns nothing rather than someone else's picture", async () => {
    const friend = { '999@lid': { eurl: PICTURE } };
    expect(await run({ WALid: '"123:7@lid"' }, friend)).toBeNull();
    expect(await run({}, friend)).toBeNull();
    expect(await run({ WALid: '"123:7@lid"' }, null)).toBeNull();
  });
});
