import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useMotionValue, useSpring, useTransform, useVelocity } from 'motion/react';

export type LiquidAxis = 'horizontal' | 'vertical';
export type LiquidStretchIntensity = 'subtle' | 'fluid' | 'vivid';

interface RectMetrics {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LiquidSlidingGroupProps {
  activeId: string | null;
  axis: LiquidAxis;
  radius?: number;
  stretchIntensity?: LiquidStretchIntensity;
  showHoverLens?: boolean;
  lensClassName?: string;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}

const SPRING_BY_INTENSITY: Record<
  LiquidStretchIntensity,
  { stiffness: number; damping: number; mass: number; stretchCap: number; squashCap: number }
> = {
  subtle: { stiffness: 460, damping: 36, mass: 0.72, stretchCap: 0.06, squashCap: 0.03 },
  fluid: { stiffness: 390, damping: 29, mass: 0.78, stretchCap: 0.14, squashCap: 0.06 },
  vivid: { stiffness: 340, damping: 24, mass: 0.85, stretchCap: 0.22, squashCap: 0.09 }
};

/**
 * Core Continuous Moving Liquid Glass Indicator.
 *
 * Uses a SINGLE persistent spring-animated glass lens element that NEVER unmounts
 * or cross-fades when switching between buttons. Instead, it measures exact button
 * geometry and glides smoothly across buttons with velocity-driven elastic liquid
 * stretching and specular refraction.
 */
export const LiquidSlidingGroup: React.FC<LiquidSlidingGroupProps> = ({
  activeId,
  axis,
  radius = 16,
  stretchIntensity = 'fluid',
  showHoverLens = true,
  lensClassName = '',
  className = '',
  style,
  children
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const hasMeasuredRef = useRef(false);
  const [hasActiveRect, setHasActiveRect] = useState(false);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoverVisible, setHoverVisible] = useState(false);

  const springCfg = SPRING_BY_INTENSITY[stretchIntensity];

  // Raw target MotionValues
  const targetX = useMotionValue(0);
  const targetY = useMotionValue(0);
  const targetW = useMotionValue(0);
  const targetH = useMotionValue(0);

  // Smooth spring-driven MotionValues (NEVER unmounted!)
  const springX = useSpring(targetX, springCfg);
  const springY = useSpring(targetY, springCfg);
  const springW = useSpring(targetW, springCfg);
  const springH = useSpring(targetH, springCfg);

  // Velocity-driven elastic liquid droplet stretch along travel axis!
  const velX = useVelocity(springX);
  const velY = useVelocity(springY);

  const scaleX = useTransform([velX, velY], ([vx, vy]: number[]) => {
    const speedX = Math.min(Math.abs(vx) / 1400, 1);
    const speedY = Math.min(Math.abs(vy) / 1400, 1);
    if (axis === 'horizontal') {
      return 1 + speedX * springCfg.stretchCap;
    }
    return 1 - speedY * springCfg.squashCap;
  });

  const scaleY = useTransform([velX, velY], ([vx, vy]: number[]) => {
    const speedX = Math.min(Math.abs(vx) / 1400, 1);
    const speedY = Math.min(Math.abs(vy) / 1400, 1);
    if (axis === 'vertical') {
      return 1 + speedY * springCfg.stretchCap;
    }
    return 1 - speedX * springCfg.squashCap;
  });

  // Subtle iOS 26 optical refraction shimmer ONLY while the droplet is actively gliding;
  // returns 'none' at rest so Chromium frees the offscreen filter layer completely.
  const motionFilter = useTransform([velX, velY], ([vx, vy]: number[]) => {
    const speed = Math.min(Math.hypot(vx, vy) / 1500, 1);
    if (speed < 0.005) return 'none';
    const bright = (1 + speed * 0.16).toFixed(3);
    return `brightness(${bright})`;
  });

  // Hover ghost glass lens springs
  const hoverTargetX = useMotionValue(0);
  const hoverTargetY = useMotionValue(0);
  const hoverTargetW = useMotionValue(0);
  const hoverTargetH = useMotionValue(0);

  const hoverSpringX = useSpring(hoverTargetX, { stiffness: 520, damping: 38, mass: 0.65 });
  const hoverSpringY = useSpring(hoverTargetY, { stiffness: 520, damping: 38, mass: 0.65 });
  const hoverSpringW = useSpring(hoverTargetW, { stiffness: 520, damping: 38, mass: 0.65 });
  const hoverSpringH = useSpring(hoverTargetH, { stiffness: 520, damping: 38, mass: 0.65 });

  const measureItem = useCallback((id: string | null): RectMetrics | null => {
    const container = containerRef.current;
    if (!container || !id) return null;
    const escaped = CSS.escape(id);
    const el = container.querySelector<HTMLElement>(`[data-liquid-id="${escaped}"]`);
    if (!el) return null;

    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    return {
      x: eRect.left - cRect.left + container.scrollLeft,
      y: eRect.top - cRect.top + container.scrollTop,
      width: eRect.width,
      height: eRect.height
    };
  }, []);

  const syncActiveLens = useCallback(
    (instant = false) => {
      const rect = measureItem(activeId);
      if (!rect || rect.width === 0 || rect.height === 0) {
        setHasActiveRect(false);
        return;
      }

      if (instant || !hasMeasuredRef.current) {
        targetX.jump(rect.x);
        targetY.jump(rect.y);
        targetW.jump(rect.width);
        targetH.jump(rect.height);
        springX.jump(rect.x);
        springY.jump(rect.y);
        springW.jump(rect.width);
        springH.jump(rect.height);
        hasMeasuredRef.current = true;
      } else {
        targetX.set(rect.x);
        targetY.set(rect.y);
        targetW.set(rect.width);
        targetH.set(rect.height);
      }
      setHasActiveRect(true);
    },
    [activeId, measureItem, springH, springW, springX, springY, targetH, targetW, targetX, targetY]
  );

  // Sync whenever activeId or children layout changes
  useLayoutEffect(() => {
    syncActiveLens(false);
    // Double-check next frame in case fonts or flex layout settled slightly later
    const raf = requestAnimationFrame(() => syncActiveLens(false));
    return () => cancelAnimationFrame(raf);
  }, [activeId, children, syncActiveLens]);

  // Keep locked on button if window resizes or sibling items change width
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const ro = new ResizeObserver(() => {
      syncActiveLens(false);
    });
    ro.observe(container);
    Array.from(container.querySelectorAll<HTMLElement>('[data-liquid-id]')).forEach((el) =>
      ro.observe(el)
    );

    const onScroll = (): void => syncActiveLens(true);
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      ro.disconnect();
      container.removeEventListener('scroll', onScroll);
    };
  }, [children, syncActiveLens]);

  // Sync sliding hover ghost lens
  useEffect(() => {
    if (!showHoverLens || !hoveredId || hoveredId === activeId) {
      setHoverVisible(false);
      return;
    }
    const rect = measureItem(hoveredId);
    if (!rect) {
      setHoverVisible(false);
      return;
    }
    if (!hoverVisible) {
      hoverTargetX.jump(rect.x);
      hoverTargetY.jump(rect.y);
      hoverTargetW.jump(rect.width);
      hoverTargetH.jump(rect.height);
      hoverSpringX.jump(rect.x);
      hoverSpringY.jump(rect.y);
      hoverSpringW.jump(rect.width);
      hoverSpringH.jump(rect.height);
    } else {
      hoverTargetX.set(rect.x);
      hoverTargetY.set(rect.y);
      hoverTargetW.set(rect.width);
      hoverTargetH.set(rect.height);
    }
    setHoverVisible(true);
  }, [
    activeId,
    hoverSpringH,
    hoverSpringW,
    hoverSpringX,
    hoverSpringY,
    hoverTargetH,
    hoverTargetW,
    hoverTargetX,
    hoverTargetY,
    hoverVisible,
    hoveredId,
    measureItem,
    showHoverLens
  ]);

  const handlePointerOver = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-liquid-id]');
    if (target && containerRef.current?.contains(target)) {
      const id = target.getAttribute('data-liquid-id');
      setHoveredId(id);
    }
  }, []);

  const handlePointerLeave = useCallback(() => {
    setHoveredId(null);
    setHoverVisible(false);
  }, []);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ position: 'relative', ...style }}
      onPointerOver={showHoverLens ? handlePointerOver : undefined}
      onPointerLeave={showHoverLens ? handlePointerLeave : undefined}
    >
      {/* Smooth sliding hover sheen */}
      {showHoverLens && (
        <motion.div
          aria-hidden="true"
          className="liquid-hover-lens"
          style={{
            x: hoverSpringX,
            y: hoverSpringY,
            width: hoverSpringW,
            height: hoverSpringH,
            borderRadius: radius
          }}
          animate={{ opacity: hoverVisible ? 1 : 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
        />
      )}

      {/* Persistent Continuous Sliding Liquid Glass Droplet Lens */}
      <motion.div
        aria-hidden="true"
        className={`liquid-lens ${lensClassName}`}
        style={{
          x: springX,
          y: springY,
          width: springW,
          height: springH,
          scaleX,
          scaleY,
          filter: motionFilter,
          borderRadius: radius,
          opacity: hasActiveRect ? 1 : 0
        }}
      />

      {children}
    </div>
  );
};
