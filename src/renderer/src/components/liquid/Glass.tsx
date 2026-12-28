import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { renderLensMaps, rimWidth, type LensMaps } from './lens';

interface GlassSize {
  width: number;
  height: number;
  radius: number;
}

/** Tracks the pane's box. The lens is redrawn only when its shape changes, never when it moves. */
function usePaneSize(ref: React.RefObject<HTMLElement | null>): GlassSize | null {
  const [size, setSize] = useState<GlassSize | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer = 0;
    const measure = (): void => {
      const next = {
        width: Math.round(el.offsetWidth),
        height: Math.round(el.offsetHeight),
        radius: Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0)
      };
      setSize((prev) =>
        prev &&
        prev.width === next.width &&
        prev.height === next.height &&
        prev.radius === next.radius
          ? prev
          : next
      );
    };
    measure();
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 90);
    });
    observer.observe(el);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [ref]);
  return size;
}

interface LensFilterProps {
  id: string;
  size: GlassSize;
  maps: LensMaps;
  reach: number;
  dispersion?: number;
}

const CHANNELS = [
  { name: 'r', matrix: '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0' },
  { name: 'g', matrix: '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0' },
  { name: 'b', matrix: '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0' }
];

const LensFilter: React.FC<LensFilterProps> = ({ id, size, maps, reach, dispersion = 0.12 }) => (
  <svg className="glass-defs" aria-hidden="true" width="0" height="0">
    <filter
      id={id}
      x="0"
      y="0"
      width={size.width}
      height={size.height}
      filterUnits="userSpaceOnUse"
      primitiveUnits="userSpaceOnUse"
      colorInterpolationFilters="sRGB"
    >
      <feImage
        href={maps.displacement}
        x="0"
        y="0"
        width={size.width}
        height={size.height}
        preserveAspectRatio="none"
        result="map"
      />
      {CHANNELS.map((channel, i) => (
        <React.Fragment key={channel.name}>
          <feDisplacementMap
            in="SourceGraphic"
            in2="map"
            scale={reach * 2 * (1 + dispersion * (1 - i))}
            xChannelSelector="R"
            yChannelSelector="G"
            result={`bent-${channel.name}`}
          />
          <feColorMatrix
            in={`bent-${channel.name}`}
            type="matrix"
            values={channel.matrix}
            result={channel.name}
          />
        </React.Fragment>
      ))}
      <feBlend in="r" in2="g" mode="screen" result="rg" />
      <feBlend in="rg" in2="b" mode="screen" />
    </filter>
  </svg>
);

interface GlassLayersProps {
  /** Widest rim allowed. Panels use a wider rim than buttons. */
  maxRim?: number;
  /** Blur behind the flat middle. Panels with text need more than small controls. */
  frost?: number;
}

/**
 * The glass itself: a bent, nearly clear rim, a frosted middle, a tint, and the light along the
 * edge. Place it as the first child of any element with the `glass` class.
 */
export const GlassLayers: React.FC<GlassLayersProps> = ({ maxRim = 22, frost = 24 }) => {
  const id = `lens-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const ref = useRef<HTMLDivElement>(null);
  const size = usePaneSize(ref);
  const band = size ? rimWidth(size.width, size.height, maxRim) : 0;
  const maps = size && band > 1 ? renderLensMaps({ ...size, band }) : null;

  return (
    <div className="glass-layers" ref={ref} aria-hidden="true">
      {maps && size && (
        <>
          <LensFilter id={id} size={size} maps={maps} reach={band * 1.6} />
          <div
            className="glass-rim"
            style={{ backdropFilter: `blur(1px) saturate(1.35) url(#${id})` }}
          />
        </>
      )}
      <div
        className="glass-frost"
        style={{
          backdropFilter: `blur(${frost}px) saturate(1.45)`,
          maskImage: maps ? `url(${maps.centre})` : undefined
        }}
      />
      <div className="glass-tint" />
      <div className="glass-shine" />
    </div>
  );
};

/** A lens for a control that slides over its own labels, such as a segmented control's thumb. */
export const SlidingLens: React.FC<{ width: number; height: number; radius: number }> = ({
  width,
  height,
  radius
}) => {
  const id = `slide-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const size = { width: Math.round(width), height: Math.round(height), radius };
  const band = rimWidth(size.width, size.height, 9);
  const maps = renderLensMaps({ ...size, band });
  if (!maps) return null;
  return (
    <>
      <LensFilter id={id} size={size} maps={maps} reach={band * 1.3} dispersion={0.08} />
      <div className="glass-rim" style={{ backdropFilter: `blur(0.4px) saturate(1.2) url(#${id})` }} />
    </>
  );
};
