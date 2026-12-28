import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { PlatformId } from '@shared/types';
import { PlatformIcon } from '../components/icons/PlatformIcons';

/** A platform's icon as an SVG `data:` address, filling a round picture up to its edge. */
export function platformMark(platform: PlatformId): string | null {
  const holder = document.createElement('div');
  const root = createRoot(holder);
  flushSync(() => root.render(<PlatformIcon platform={platform} size={128} active />));
  const icon = holder.querySelector('svg');
  icon?.setAttribute('viewBox', '4 4 40 40');
  const source = icon && new XMLSerializer().serializeToString(icon);
  root.unmount();
  return source ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}` : null;
}
