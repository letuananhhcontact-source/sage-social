import React from 'react';
import { GlassLayers } from '../liquid/Glass';

/** Covers the whole window before any account can be opened (first run, missing Network Drive). */
export const FullScreenPanel: React.FC<{
  trafficLights: React.ReactNode;
  children: React.ReactNode;
}> = ({ trafficLights, children }) => (
  <div className="fullscreen">
    <div className="aurora" aria-hidden="true" />
    <div className="fullscreen-head drag">{trafficLights}</div>
    <div className="fullscreen-body scroll">
      <div className="fullscreen-card glass">
        <GlassLayers maxRim={24} frost={30} />
        {children}
      </div>
    </div>
  </div>
);
