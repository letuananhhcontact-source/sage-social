import React from 'react';

interface TrafficLightsProps {
  isMaximized: boolean;
  closeTitle: string;
  onClose: () => void;
  onMinimize: () => void;
  onMaximizeToggle: () => void;
}

/** Close, minimise and zoom, at the top left as on macOS. Symbols appear on hover. */
export const TrafficLights: React.FC<TrafficLightsProps> = ({
  isMaximized,
  closeTitle,
  onClose,
  onMinimize,
  onMaximizeToggle
}) => (
  <div className="traffic no-drag">
    <button type="button" className="light light-close" title={closeTitle} aria-label={closeTitle} onClick={onClose}>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3.6 3.6l4.8 4.8M8.4 3.6L3.6 8.4" />
      </svg>
    </button>
    <button type="button" className="light light-min" title="Thu nhỏ" aria-label="Thu nhỏ" onClick={onMinimize}>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3 6h6" />
      </svg>
    </button>
    <button
      type="button"
      className="light light-zoom"
      title={isMaximized ? 'Khôi phục kích thước' : 'Phóng to'}
      aria-label={isMaximized ? 'Khôi phục kích thước' : 'Phóng to'}
      onClick={onMaximizeToggle}
    >
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d={isMaximized ? 'M6 6V3.2M6 6H3.2M6 6v2.8M6 6h2.8' : 'M3.4 6.4v2.2h2.2M8.6 5.6V3.4H6.4'} />
      </svg>
    </button>
  </div>
);
