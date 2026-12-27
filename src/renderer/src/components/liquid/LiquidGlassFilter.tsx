import React from 'react';

/**
 * Specular refraction is now rendered directly via pure CSS Fresnel rims & gradients
 * to avoid allocating an unused offscreen SVG feTurbulence/feDisplacementMap filter.
 */
export const LiquidGlassFilter: React.FC = () => null;
