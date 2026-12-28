/**
 * Real refraction for glass edges.
 *
 * A pane of liquid glass is flat in the middle and curved only along its rim, so only the rim bends
 * what lies behind it. The bend is drawn into a displacement map (red = x, green = y) from the
 * rounded-rectangle distance field, then applied by an SVG filter used as a `backdrop-filter`.
 * Red, green and blue bend by slightly different amounts, which gives the faint colour fringe.
 */
export interface LensShape {
  width: number;
  height: number;
  radius: number;
  /** Width of the curved rim, in CSS pixels. */
  band: number;
}

/** The rim never takes more than 30% of the shorter side, so small controls keep a flat middle. */
export function rimWidth(width: number, height: number, max: number): number {
  return Math.min(max, Math.min(width, height) * 0.3);
}

/** Distance from a point to the pane's edge (positive inside) and the outward direction. */
export function edgeAt(
  x: number,
  y: number,
  { width, height, radius }: LensShape
): { inside: number; nx: number; ny: number } {
  const px = x - width / 2;
  const py = y - height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  const qx = Math.abs(px) - (width / 2 - r);
  const qy = Math.abs(py) - (height / 2 - r);
  const sx = Math.sign(px) || 1;
  const sy = Math.sign(py) || 1;
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy) || 1;
    return { inside: r - len, nx: (sx * qx) / len, ny: (sy * qy) / len };
  }
  return qx > qy ? { inside: r - qx, nx: sx, ny: 0 } : { inside: r - qy, nx: 0, ny: sy };
}

/** How far the rim bends light: strongest at the very edge, easing to nothing where it is flat. */
export function bendAt(inside: number, band: number): number {
  const t = Math.min(1, Math.max(0, inside / band));
  return 1 - Math.sqrt((2 - t) * t);
}

const MAP_SCALE = 0.5;
const cache = new Map<string, LensMaps>();
const CACHE_LIMIT = 48;

export interface LensMaps {
  /** Displacement map for `feImage`. */
  displacement: string;
  /** Alpha mask: clear along the rim, solid in the middle. Keeps the frost off the curved edge. */
  centre: string;
}

export function renderLensMaps(shape: LensShape): LensMaps | null {
  const width = Math.round(shape.width);
  const height = Math.round(shape.height);
  if (width < 8 || height < 8) return null;
  const key = `${width}x${height}r${Math.round(shape.radius)}b${shape.band.toFixed(1)}`;
  const known = cache.get(key);
  if (known) return known;

  const w = Math.max(1, Math.round(width * MAP_SCALE));
  const h = Math.max(1, Math.round(height * MAP_SCALE));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const bend = ctx.createImageData(w, h);
  const mask = ctx.createImageData(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const edge = edgeAt((x + 0.5) / MAP_SCALE, (y + 0.5) / MAP_SCALE, { ...shape, width, height });
      const amount = bendAt(edge.inside, shape.band);
      bend.data[i] = Math.round(127.5 - 127.5 * edge.nx * amount);
      bend.data[i + 1] = Math.round(127.5 - 127.5 * edge.ny * amount);
      bend.data[i + 2] = 128;
      bend.data[i + 3] = 255;
      const t = Math.min(1, Math.max(0, edge.inside / (shape.band * 0.8)));
      mask.data[i + 3] = Math.round(255 * t * t * (3 - 2 * t));
    }
  }
  ctx.putImageData(bend, 0, 0);
  const displacement = canvas.toDataURL('image/png');
  ctx.putImageData(mask, 0, 0);
  const maps = { displacement, centre: canvas.toDataURL('image/png') };

  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
  cache.set(key, maps);
  return maps;
}
