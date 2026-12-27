import React, { useEffect } from 'react';
import { PLATFORMS } from '@shared/platforms';
import type { PlatformId } from '@shared/types';

interface AmbientAuroraProps {
  activePlatform: PlatformId;
}

/**
 * Living refractive caustic light field behind the Liquid Glass surfaces.
 * Smoothly adapts its chromatic hue to the active social platform.
 */
export const AmbientAurora: React.FC<AmbientAuroraProps> = ({ activePlatform }) => {
  useEffect(() => {
    const def = PLATFORMS[activePlatform];
    const root = document.documentElement;
    root.style.setProperty('--platform-rgb', def.accentRgb);
    root.style.setProperty('--platform-secondary-rgb', def.secondaryRgb);
  }, [activePlatform]);

  return (
    <div className="aurora-canvas" aria-hidden="true">
      <div className="aurora-orb aurora-orb-1" />
      <div className="aurora-orb aurora-orb-2" />
      <div className="aurora-orb aurora-orb-3" />
      <div className="aurora-grain" />
    </div>
  );
};
