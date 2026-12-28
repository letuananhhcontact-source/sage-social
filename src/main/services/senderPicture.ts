import fs from 'node:fs/promises';
import type { WebContents } from 'electron';
import { toastPictureFile } from './alertRules';

const MOST_BYTES = 3_000_000;
const PAGE_ANSWERS_WITHIN_MS = 2_000;

function dataUrl(bytes: Uint8Array, type = 'image/png'): string | null {
  if (bytes.length === 0 || bytes.length > MOST_BYTES) return null;
  return `data:${type};base64,${Buffer.from(bytes).toString('base64')}`;
}

/** The sender's picture out of a Windows notification of another app. */
export async function pictureOfToast(source: string, appId: string): Promise<string | null> {
  const file = toastPictureFile(source, appId, process.env.LOCALAPPDATA ?? '');
  if (!file) return null;
  try {
    return dataUrl(await fs.readFile(file));
  } catch {
    return null;
  }
}

/** A picture a page refers to, loaded the way the page itself would. */
export async function pictureOfPage(page: WebContents, address: string): Promise<string | null> {
  if (address.startsWith('data:image/')) return address.length < MOST_BYTES ? address : null;
  if (!/^https?:\/\//i.test(address) || page.isDestroyed()) return null;
  try {
    const answer = await page.session.fetch(address, {
      signal: AbortSignal.timeout(PAGE_ANSWERS_WITHIN_MS)
    });
    const type = answer.headers.get('content-type')?.split(';')[0].trim() ?? '';
    if (!answer.ok || !type.startsWith('image/')) return null;
    return dataUrl(new Uint8Array(await answer.arrayBuffer()), type);
  } catch {
    return null;
  }
}

/** Runs in the page: the address of the picture shown next to someone's name, or ''. */
function findPictureOf(name: string): string {
  const addressOf = (picture: Element): string => {
    const box = picture.getBoundingClientRect();
    if (box.width > 0 && (box.width < 20 || box.width > 200)) return '';
    const link = picture.getAttribute('xlink:href') ?? picture.getAttribute('href');
    const address = picture instanceof HTMLImageElement ? picture.currentSrc || picture.src : link;
    return address ?? '';
  };
  const matches = (label: string | null | undefined): boolean =>
    label === name || Boolean(label?.startsWith(`${name},`));

  const pictures = [...document.querySelectorAll('img, svg image')].slice(0, 1500);
  for (const picture of pictures) {
    const label =
      picture.getAttribute('alt') || picture.closest('[aria-label]')?.getAttribute('aria-label');
    if (matches(label) && addressOf(picture)) return addressOf(picture);
  }
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let count = 0; count < 20_000 && texts.nextNode(); count += 1) {
    if (texts.currentNode.nodeValue?.trim() !== name) continue;
    let around = texts.currentNode.parentElement;
    for (let up = 0; around && up < 8; up += 1, around = around.parentElement) {
      const nearby = [...around.querySelectorAll('img, svg image')];
      // Several people: this is a whole list, not the one entry with the name.
      if (nearby.length > 3) break;
      const address = nearby.map(addressOf).find(Boolean);
      if (address) return address;
    }
  }
  return '';
}

/** The picture a page shows for someone who is only known by name. */
export async function pictureByName(page: WebContents, name: string): Promise<string | null> {
  if (page.isDestroyed() || !name) return null;
  try {
    const address: unknown = await page.executeJavaScript(
      `(${findPictureOf.toString()})(${JSON.stringify(name)})`
    );
    return typeof address === 'string' ? await pictureOfPage(page, address) : null;
  } catch {
    return null;
  }
}
