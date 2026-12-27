import React from 'react';
import type { PlatformId } from '@shared/types';

interface IconProps {
  size?: number;
  active?: boolean;
}

export const SageBrandIcon: React.FC<{ size?: number }> = ({ size = 28 }) => {
  const clipId = React.useId();
  return (
    <svg width={size} height={size} viewBox="0 0 128 128" fill="none">
      <defs>
        <clipPath id={clipId}>
          <rect x="4" y="4" width="120" height="120" rx="28" />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        {/* Underlying Account #2 revealed at top-right */}
        <rect x="4" y="4" width="120" height="120" fill="#DBEAFE" />
        <circle cx="101" cy="25" r="7" fill="#172554" />
        {/* Front Account #1 tile with peeled top-right corner */}
        <path d="M 4 4 H 68 L 124 60 V 124 H 4 Z" fill="#1D4ED8" />
        {/* Clean flat origami turned corner */}
        <path d="M 68 4 V 42 C 68 52 76 60 86 60 H 124 L 68 4 Z" fill="#3B82F6" />
        {/* Account #1 friendly face */}
        <rect x="24" y="62" width="9" height="16" rx="4.5" fill="#FFFFFF" />
        <rect x="50" y="62" width="9" height="16" rx="4.5" fill="#FFFFFF" />
        <path
          d="M 24 93 C 33 105 50 105 59 93"
          stroke="#FFFFFF"
          strokeWidth="7.5"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
};

/**
 * High-precision official-grade brand SVG icons crafted on a unified 48x48 iOS squircle
 * grid with subtle studio lighting and Liquid Glass specular top-rim polish.
 */
export const PlatformIcon: React.FC<{ platform: PlatformId } & IconProps> = ({
  platform,
  size = 32,
  active = false
}) => {
  const uid = React.useId().replace(/:/g, '');
  const opacity = active ? 1 : 0.9;

  switch (platform) {
    case 'zalo':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" style={{ opacity }}>
          <defs>
            <linearGradient id={`${uid}_bg`} x1="24" y1="2" x2="24" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#0A8BFF" />
              <stop offset="52%" stopColor="#0068FF" />
              <stop offset="100%" stopColor="#004FD6" />
            </linearGradient>
            <linearGradient id={`${uid}_sheen`} x1="24" y1="2" x2="24" y2="24" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uid}_rim`} x1="8" y1="2" x2="40" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.58" />
              <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.22" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="44" height="44" rx="12.5" fill={`url(#${uid}_bg)`} />
          <rect x="2" y="2" width="44" height="22" rx="12.5" fill={`url(#${uid}_sheen)`} />
          <rect x="2.6" y="2.6" width="42.8" height="42.8" rx="11.9" stroke={`url(#${uid}_rim)`} strokeWidth="1.2" />

          {/* Iconic Zalo rounded white speech bubble */}
          <path
            d="M24 10.5C15.5 10.5 8.6 16.3 8.6 23.5C8.6 27.4 10.7 31 14 33.3C13.6 35 12.6 36.6 11.4 37.7C11.1 38 11.3 38.5 11.8 38.5C14.7 38.4 17.4 37.3 19.3 36C20.8 36.4 22.4 36.6 24 36.6C32.5 36.6 39.4 30.8 39.4 23.5C39.4 16.3 32.5 10.5 24 10.5Z"
            fill="#FFFFFF"
          />

          {/* Precision geometric bold "Zalo" vector wordmark inside bubble */}
          <path
            d="M13.3 20.1H18.1L13.3 27.2H18.2"
            stroke="#0068FF"
            strokeWidth="2.05"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="22.4" cy="24.9" r="2.05" stroke="#0068FF" strokeWidth="1.85" />
          <path d="M24.45 22.9V27.1" stroke="#0068FF" strokeWidth="1.85" strokeLinecap="round" />
          <path d="M27.3 19.7V27.1" stroke="#0068FF" strokeWidth="1.95" strokeLinecap="round" />
          <circle cx="32.0" cy="24.9" r="2.05" stroke="#0068FF" strokeWidth="1.9" />
        </svg>
      );

    case 'facebook':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" style={{ opacity }}>
          <defs>
            <clipPath id={`${uid}_clip`}>
              <rect x="2" y="2" width="44" height="44" rx="12.5" />
            </clipPath>
            <linearGradient id={`${uid}_bg`} x1="24" y1="2" x2="24" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#268CFF" />
              <stop offset="52%" stopColor="#1877F2" />
              <stop offset="100%" stopColor="#0C56C9" />
            </linearGradient>
            <linearGradient id={`${uid}_sheen`} x1="24" y1="2" x2="24" y2="23" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.32" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uid}_rim`} x1="8" y1="2" x2="40" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.56" />
              <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.22" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${uid}_clip)`}>
            <rect x="2" y="2" width="44" height="44" fill={`url(#${uid}_bg)`} />
            <rect x="2" y="2" width="44" height="21" fill={`url(#${uid}_sheen)`} />
            {/* Iconic official Facebook lowercase 'f' rising cleanly from bottom edge */}
            <path
              d="M31.4 46V30.5H36.4L37.3 24.4H31.4V20.5C31.4 18.7 31.9 17.5 34.4 17.5H37.6V12.1C37.0 12.0 35.0 11.8 32.7 11.8C27.8 11.8 24.4 14.8 24.4 20.3V24.4H19.2V30.5H24.4V46H31.4Z"
              fill="#FFFFFF"
            />
          </g>
          <rect x="2.6" y="2.6" width="42.8" height="42.8" rx="11.9" stroke={`url(#${uid}_rim)`} strokeWidth="1.2" />
        </svg>
      );

    case 'instagram':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" style={{ opacity }}>
          <defs>
            <clipPath id={`${uid}_clip`}>
              <rect x="2" y="2" width="44" height="44" rx="12.5" />
            </clipPath>
            <linearGradient id={`${uid}_base`} x1="8" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4F5BD5" />
              <stop offset="48%" stopColor="#962FBF" />
              <stop offset="100%" stopColor="#D62976" />
            </linearGradient>
            <radialGradient id={`${uid}_warm`} cx="26%" cy="98%" r="92%" gradientUnits="objectBoundingBox">
              <stop offset="0%" stopColor="#FEDA75" />
              <stop offset="28%" stopColor="#FA7E1E" />
              <stop offset="56%" stopColor="#D62976" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#962FBF" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`${uid}_sheen`} x1="24" y1="2" x2="24" y2="22" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uid}_rim`} x1="8" y1="2" x2="40" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.56" />
              <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.1" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.24" />
            </linearGradient>
          </defs>
          <g clipPath={`url(#${uid}_clip)`}>
            <rect x="2" y="2" width="44" height="44" fill={`url(#${uid}_base)`} />
            <rect x="2" y="2" width="44" height="44" fill={`url(#${uid}_warm)`} />
            <rect x="2" y="2" width="44" height="20" fill={`url(#${uid}_sheen)`} />
          </g>
          <rect x="2.6" y="2.6" width="42.8" height="42.8" rx="11.9" stroke={`url(#${uid}_rim)`} strokeWidth="1.2" />

          {/* Bold official Instagram camera silhouette */}
          <rect
            x="12.4"
            y="12.4"
            width="23.2"
            height="23.2"
            rx="6.8"
            stroke="#FFFFFF"
            strokeWidth="3.1"
          />
          <circle cx="24" cy="24" r="5.6" stroke="#FFFFFF" strokeWidth="3.1" />
          <circle cx="30.7" cy="17.3" r="1.8" fill="#FFFFFF" />
        </svg>
      );

    case 'linkedin':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" style={{ opacity }}>
          <defs>
            <linearGradient id={`${uid}_bg`} x1="24" y1="2" x2="24" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#1480E8" />
              <stop offset="52%" stopColor="#0A66C2" />
              <stop offset="100%" stopColor="#074B92" />
            </linearGradient>
            <linearGradient id={`${uid}_sheen`} x1="24" y1="2" x2="24" y2="23" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.3" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uid}_rim`} x1="8" y1="2" x2="40" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.54" />
              <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.22" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="44" height="44" rx="12.5" fill={`url(#${uid}_bg)`} />
          <rect x="2" y="2" width="44" height="21" rx="12.5" fill={`url(#${uid}_sheen)`} />
          <rect x="2.6" y="2.6" width="42.8" height="42.8" rx="11.9" stroke={`url(#${uid}_rim)`} strokeWidth="1.2" />

          {/* Authentic geometric LinkedIn 'in' mark */}
          <circle cx="15.2" cy="14.9" r="2.75" fill="#FFFFFF" />
          <rect x="12.7" y="20.2" width="5.0" height="15.7" rx="1.0" fill="#FFFFFF" />
          <path
            d="M21.4 20.2H26.1V22.4H26.2C26.9 21.1 28.6 19.7 31.1 19.7C35.8 19.7 36.7 22.8 36.7 26.8V35.9H31.7V27.8C31.7 25.9 31.6 23.6 29.1 23.6C26.6 23.6 26.3 25.5 26.3 27.6V35.9H21.4V20.2Z"
            fill="#FFFFFF"
          />
        </svg>
      );

    case 'telegram':
      return (
        <svg width={size} height={size} viewBox="0 0 48 48" fill="none" style={{ opacity }}>
          <defs>
            <linearGradient id={`${uid}_bg`} x1="24" y1="2" x2="24" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3CB7EC" />
              <stop offset="52%" stopColor="#24A1DE" />
              <stop offset="100%" stopColor="#1884BF" />
            </linearGradient>
            <linearGradient id={`${uid}_sheen`} x1="24" y1="2" x2="24" y2="23" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`${uid}_rim`} x1="8" y1="2" x2="40" y2="46" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.58" />
              <stop offset="45%" stopColor="#FFFFFF" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.22" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="44" height="44" rx="12.5" fill={`url(#${uid}_bg)`} />
          <rect x="2" y="2" width="44" height="21" rx="12.5" fill={`url(#${uid}_sheen)`} />
          <rect x="2.6" y="2.6" width="42.8" height="42.8" rx="11.9" stroke={`url(#${uid}_rim)`} strokeWidth="1.2" />

          {/* Authentic 3-facet folded Telegram paper airplane */}
          <path
            d="M36.3 14.5L32.1 34.1C31.8 35.4 31.0 35.7 29.8 35.1L23.5 30.4L20.5 33.3C20.2 33.6 19.9 33.9 19.2 33.9L19.7 27.5L31.4 17.0C31.9 16.5 31.3 16.3 30.6 16.7L16.2 25.8L9.9 23.8C8.6 23.4 8.6 22.5 10.2 21.9L34.5 12.6C35.6 12.2 36.6 12.9 36.3 14.5Z"
            fill="#FFFFFF"
          />
          {/* Inner crease shadow facet */}
          <path
            d="M16.2 25.8L30.6 16.7C31.3 16.3 31.9 16.5 31.4 17.0L19.7 27.5L19.2 33.9L16.2 25.8Z"
            fill="#CFE4F5"
          />
          {/* Bottom fold under-triangle */}
          <path
            d="M19.7 27.5L19.2 33.9C19.9 33.9 20.2 33.6 20.5 33.3L23.5 30.4L19.7 27.5Z"
            fill="#A6C7E2"
          />
        </svg>
      );
  }
};
