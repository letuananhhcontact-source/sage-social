import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';

interface GlassModalFrameProps {
  title: string;
  subtitle?: string;
  maxWidth?: number;
  backdropDataUrl: string | null;
  onClose: () => void;
  children: React.ReactNode;
}

export const GlassModalFrame: React.FC<GlassModalFrameProps> = ({
  title,
  subtitle,
  maxWidth = 600,
  backdropDataUrl,
  onClose,
  children
}) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onClose}
      className="no-drag"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        background: 'var(--modal-scrim-bg)',
        backdropFilter: 'blur(22px) saturate(160%)',
        WebkitBackdropFilter: 'blur(22px) saturate(160%)'
      }}
    >
      {/* Real Frosted Preview of the Active Social View Behind the Modal */}
      {backdropDataUrl && (
        <img
          src={backdropDataUrl}
          alt=""
          aria-hidden="true"
          style={{
            position: 'fixed',
            top: 'calc(var(--topbar-height) + var(--shell-gap) * 2)',
            left: 'calc(var(--rail-width) + var(--shell-gap) * 2)',
            right: 'var(--shell-gap)',
            bottom: 'var(--shell-gap)',
            width: 'calc(100vw - var(--rail-width) - var(--shell-gap) * 3)',
            height: 'calc(100vh - var(--topbar-height) - var(--shell-gap) * 3)',
            objectFit: 'cover',
            borderRadius: 'var(--viewport-radius)',
            filter: 'var(--modal-backdrop-filter)',
            opacity: 0.85,
            pointerEvents: 'none',
            zIndex: -1
          }}
        />
      )}

      <motion.div
        initial={{ opacity: 0, y: 18, scale: 0.965 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 12, scale: 0.97 }}
        transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.8 }}
        onClick={(e) => e.stopPropagation()}
        className="liquid-glass-strong"
        style={{
          width: '100%',
          maxWidth,
          maxHeight: '86vh',
          borderRadius: 24,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 14,
            padding: '20px 22px 16px',
            borderBottom: '1px solid var(--divider)'
          }}
        >
          <div>
            <h2
              style={{
                fontSize: 18,
                fontWeight: 700,
                letterSpacing: '-0.015em',
                color: 'var(--text-primary)'
              }}
            >
              {title}
            </h2>
            {subtitle && (
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            className="glass-icon-btn"
            onClick={onClose}
            style={{ width: 32, height: 32, borderRadius: 11 }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Scrollable Content */}
        <div
          className="thin-scroll"
          style={{
            padding: '18px 22px 22px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: 16
          }}
        >
          {children}
        </div>
      </motion.div>
    </motion.div>
  );
};
