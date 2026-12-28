import type { WebContents } from 'electron';
import type { PlatformId, SocialAccount } from '@shared/types';

/** Runs in the app's own window, which can draw every kind of picture websites use. */
async function draw(picture: string | null, color: string, name: string): Promise<string | null> {
  const side = 128;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const brush = canvas.getContext('2d');
  if (!brush) return null;

  brush.fillStyle = color;
  brush.fillRect(0, 0, side, side);
  const image = new Image();
  const loaded = picture
    ? await new Promise<boolean>((resolve) => {
        image.onload = () => resolve(image.naturalWidth > 0);
        image.onerror = () => resolve(false);
        image.src = picture;
      })
    : false;
  if (loaded) {
    // Whatever is see-through in it stands on white, as in the sidebar.
    brush.fillStyle = '#ffffff';
    brush.fillRect(0, 0, side, side);
    const scale = side / Math.min(image.naturalWidth, image.naturalHeight);
    const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
    brush.imageSmoothingQuality = 'high';
    brush.drawImage(image, (side - width) / 2, (side - height) / 2, width, height);
  } else {
    // Initials, the way the sidebar shows an account without a picture.
    const [r, g, b] = brush.getImageData(0, 0, 1, 1).data;
    brush.fillStyle = 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? 'rgba(0, 0, 0, 0.82)' : '#ffffff';
    brush.font = '600 52px "Segoe UI", sans-serif';
    brush.textAlign = 'center';
    brush.textBaseline = 'middle';
    const words = name.trim().split(/\s+/).filter(Boolean);
    const letters =
      words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] ?? '?').slice(0, 2);
    brush.fillText(letters.toUpperCase(), side / 2, side / 2 + 3);
  }
  return canvas.toDataURL('image/png');
}

/** The picture of an account or a person, or the initials, as a PNG `data:` address. */
export async function drawAccountPicture(
  window: WebContents,
  { avatar, accentColor, name }: Pick<SocialAccount, 'avatar' | 'accentColor' | 'name'>
): Promise<string | null> {
  const input = [avatar ?? null, accentColor, name].map((part) => JSON.stringify(part)).join(',');
  const result: unknown = await window.executeJavaScript(`(${draw.toString()})(${input})`);
  return typeof result === 'string' && result.startsWith('data:image/png;base64,') ? result : null;
}

/** A platform's icon as a `data:` address, for when it is not known who wrote. */
export async function platformMark(
  window: WebContents,
  platform: PlatformId
): Promise<string | null> {
  const mark: unknown = await window.executeJavaScript(
    `window.sagePlatformMark?.(${JSON.stringify(platform)})`
  );
  return typeof mark === 'string' && mark.startsWith('data:image/') ? mark : null;
}
