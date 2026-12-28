import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  motion,
  useMotionValue,
  useMotionValueEvent,
  useSpring,
  useTransform,
  useVelocity
} from 'motion/react';
import type { AppSettings } from '@shared/types';
import { SlidingLens } from './Glass';

export type LiquidStretchIntensity = AppSettings['liquidStretchIntensity'];

interface LiquidSlidingGroupProps {
  activeId: string | null;
  axis: 'horizontal' | 'vertical';
  radius?: number;
  stretchIntensity?: LiquidStretchIntensity;
  className?: string;
  role?: string;
  label?: string;
  children: React.ReactNode;
}

const SPRINGS: Record<
  Exclude<LiquidStretchIntensity, 'off'>,
  { stiffness: number; damping: number; mass: number; stretch: number }
> = {
  subtle: { stiffness: 520, damping: 44, mass: 0.7, stretch: 0.04 },
  fluid: { stiffness: 420, damping: 33, mass: 0.75, stretch: 0.1 },
  vivid: { stiffness: 340, damping: 25, mass: 0.85, stretch: 0.17 }
};

/** Below this speed (px/s) the thumb is at rest: plain, and underneath the labels. */
const REST_SPEED = 45;

/**
 * One selection thumb that glides between the items marked with `data-liquid-id`. At rest it is a
 * plain highlight; while it travels it becomes a lens above the labels and bends them as it passes.
 */
export const LiquidSlidingGroup: React.FC<LiquidSlidingGroupProps> = ({
  activeId,
  axis,
  radius = 10,
  stretchIntensity = 'fluid',
  className = '',
  role,
  label,
  children
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const placedRef = useRef(false);
  const still = stretchIntensity === 'off';
  const [thumb, setThumb] = useState<{ width: number; height: number } | null>(null);
  const [moving, setMoving] = useState(false);
  const spring = SPRINGS[stretchIntensity === 'off' ? 'subtle' : stretchIntensity];

  const targetX = useMotionValue(0);
  const targetY = useMotionValue(0);
  const targetW = useMotionValue(0);
  const targetH = useMotionValue(0);
  const x = useSpring(targetX, spring);
  const y = useSpring(targetY, spring);
  const width = useSpring(targetW, spring);
  const height = useSpring(targetH, spring);

  const speed = useVelocity(axis === 'horizontal' ? x : y);
  const along = useTransform(speed, (v) => 1 + Math.min(Math.abs(v) / 1500, 1) * spring.stretch);
  const across = useTransform(along, (s) => 1 - (s - 1) * 0.45);
  useMotionValueEvent(speed, 'change', (v) => setMoving(Math.abs(v) > REST_SPEED));

  const place = useCallback(() => {
    const container = containerRef.current;
    const item = activeId
      ? container?.querySelector<HTMLElement>(`[data-liquid-id="${CSS.escape(activeId)}"]`)
      : null;
    if (!container || !item || !item.offsetWidth) {
      setThumb(null);
      placedRef.current = false;
      return;
    }
    // Layout positions, not on-screen ones: a dialog is still growing when its picker first appears.
    let left = 0;
    let top = 0;
    for (let el: HTMLElement | null = item; el && el !== container; ) {
      left += el.offsetLeft;
      top += el.offsetTop;
      el = el.offsetParent as HTMLElement | null;
    }
    const size = { width: item.offsetWidth, height: item.offsetHeight };
    const next = [left, top, size.width, size.height];
    [targetX, targetY, targetW, targetH].forEach((value, i) => {
      if (placedRef.current && !still) value.set(next[i]);
      else {
        value.jump(next[i]);
        [x, y, width, height][i].jump(next[i]);
      }
    });
    placedRef.current = true;
    setThumb((prev) =>
      prev && prev.width === size.width && prev.height === size.height ? prev : size
    );
  }, [activeId, height, still, targetH, targetW, targetX, targetY, width, x, y]);

  useLayoutEffect(() => {
    place();
  }, [children, place]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(place);
    observer.observe(container);
    return () => observer.disconnect();
  }, [place]);

  return (
    <div
      ref={containerRef}
      className={`sliding-group ${className}`}
      role={role}
      aria-label={label}
      data-moving={moving && !still ? '' : undefined}
    >
      <motion.div
        aria-hidden="true"
        className="sliding-thumb"
        style={{
          x,
          y,
          width,
          height,
          scaleX: axis === 'horizontal' ? along : across,
          scaleY: axis === 'horizontal' ? across : along,
          borderRadius: radius,
          opacity: thumb ? 1 : 0
        }}
      >
        {moving && !still && thumb && <SlidingLens {...thumb} radius={radius} />}
      </motion.div>
      {children}
    </div>
  );
};
