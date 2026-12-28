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

/** Brand marks on a 24x24 grid, from Simple Icons (CC0). */
const BRAND_GLYPHS = {
  whatsapp: 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z',
  line: 'M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314',
  x: 'M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z',
  tiktok: 'M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z',
  threads: 'M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z',
  discord: 'M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z'
};

/** A tile with the same light, sheen and rim as the hand-drawn icons below. */
const BrandTile: React.FC<{
  size: number;
  opacity: number;
  colors: [string, string, string];
  children: React.ReactNode;
}> = ({ size, opacity, colors, children }) => {
  const uid = React.useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" style={{ opacity }}>
      <defs>
        <linearGradient id={`${uid}_bg`} x1="24" y1="2" x2="24" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={colors[0]} />
          <stop offset="52%" stopColor={colors[1]} />
          <stop offset="100%" stopColor={colors[2]} />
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
      {children}
    </svg>
  );
};

/** Centres a 24x24 mark on the tile, `span` units wide. */
const place = (span: number): string => `translate(${24 - span / 2} ${24 - span / 2}) scale(${span / 24})`;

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

    case 'whatsapp':
      return (
        <BrandTile size={size} opacity={opacity} colors={['#4BE584', '#25D366', '#12A84A']}>
          <path d={BRAND_GLYPHS.whatsapp} transform={place(29)} fill="#FFFFFF" />
        </BrandTile>
      );

    case 'line':
      return (
        <BrandTile size={size} opacity={opacity} colors={['#2BE074', '#06C755', '#04A044']}>
          <path d={BRAND_GLYPHS.line} transform={place(32)} fill="#FFFFFF" />
        </BrandTile>
      );

    case 'x':
      return (
        <BrandTile size={size} opacity={opacity} colors={['#3A3F45', '#14181C', '#000000']}>
          <path d={BRAND_GLYPHS.x} transform={place(23)} fill="#FFFFFF" />
        </BrandTile>
      );

    case 'tiktok':
      return (
        <BrandTile size={size} opacity={opacity} colors={['#34343A', '#121214', '#000000']}>
          <g transform={place(26)}>
            <path d={BRAND_GLYPHS.tiktok} transform="translate(-1 -0.7)" fill="#25F4EE" />
            <path d={BRAND_GLYPHS.tiktok} transform="translate(1 0.7)" fill="#FE2C55" />
            <path d={BRAND_GLYPHS.tiktok} fill="#FFFFFF" />
          </g>
        </BrandTile>
      );

    case 'threads':
      return (
        <BrandTile size={size} opacity={opacity} colors={['#3A3A3E', '#161618', '#000000']}>
          <path d={BRAND_GLYPHS.threads} transform={place(28)} fill="#FFFFFF" />
        </BrandTile>
      );

    case 'discord':
      return (
        <BrandTile size={size} opacity={opacity} colors={['#7A85FA', '#5865F2', '#404CD0']}>
          <path d={BRAND_GLYPHS.discord} transform={place(29)} fill="#FFFFFF" />
        </BrandTile>
      );

    case 'web':
      return (
        <BrandTile size={size} opacity={opacity} colors={['#8A9BB2', '#64748B', '#475569']}>
          <g stroke="#FFFFFF" strokeWidth="2.6" strokeLinecap="round">
            <circle cx="24" cy="24" r="12.4" />
            <ellipse cx="24" cy="24" rx="5.4" ry="12.4" />
            <path d="M12.6 20H35.4M12.6 28H35.4" />
          </g>
        </BrandTile>
      );
  }
};
