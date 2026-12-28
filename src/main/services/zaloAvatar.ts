import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const ZALO_IMAGE_HOST = /(?:^|\.)(?:zadn|zdn)\.vn$/;

/**
 * The link to the signed-in user's own picture, from Zalo PC's cache of names and pictures.
 * Only that one row is read, and from a private copy, so Zalo's files are never opened in place.
 */
export async function readZaloAvatarUrl(profileHome: string): Promise<string | null> {
  const dbDir = path.join(
    profileHome,
    'AppData',
    'Roaming',
    'ZaloData',
    'Database',
    '_production'
  );
  const userId = await findSignedInUser(dbDir);
  if (!userId) return null;

  const copyDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sage-zalo-'));
  try {
    const copy = path.join(copyDir, 'Storage.db');
    await fs.copyFile(path.join(dbDir, 'Storage.db'), copy);
    // Recent changes are still in the write-ahead log while Zalo is running.
    await fs.copyFile(path.join(dbDir, 'Storage.db-wal'), `${copy}-wal`).catch(() => {});

    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(copy);
    try {
      const row = db.prepare('SELECT val FROM "info-cache" WHERE key = ?').get(`0_${userId}`);
      return pickPicture(row?.val);
    } finally {
      db.close();
    }
  } catch {
    // Not signed in yet, or Zalo was writing while the copy was made: tried again later.
    return null;
  } finally {
    await fs.rm(copyDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Zalo keeps one folder per user; the one written to last belongs to whoever is signed in. */
async function findSignedInUser(dbDir: string): Promise<string | null> {
  const names = await fs.readdir(dbDir).catch(() => [] as string[]);
  let newest: { id: string; at: number } | null = null;
  for (const id of names.filter((name) => /^\d{6,}$/.test(name))) {
    const files = await fs.readdir(path.join(dbDir, id)).catch(() => [] as string[]);
    for (const file of files) {
      const at = await fs.stat(path.join(dbDir, id, file)).then(
        (stat) => stat.mtimeMs,
        () => 0
      );
      if (!newest || at > newest.at) newest = { id, at };
    }
  }
  return newest?.id ?? null;
}

function pickPicture(value: unknown): string | null {
  const text = value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : value;
  if (typeof text !== 'string') return null;
  const { avatar } = JSON.parse(text) as { avatar?: unknown };
  if (typeof avatar !== 'string') return null;
  const url = new URL(avatar);
  if (url.protocol !== 'https:' || !ZALO_IMAGE_HOST.test(url.hostname)) return null;
  // Zalo's own placeholder: the initials say more.
  return url.pathname.endsWith('/default') ? null : avatar;
}
