import React, { useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { GlassLayers } from '../liquid/Glass';

interface SheetProps {
  title: string;
  subtitle?: string;
  width?: number;
  /** Picture of the account view, which is hidden while a sheet is open. */
  backdrop: string | null;
  /** Without it the sheet cannot be dismissed, e.g. while data is being moved. */
  onClose?: () => void;
  footer?: React.ReactNode;
  /** Replaces the usual header and body, for windows with their own sidebar. */
  bare?: boolean;
  children: React.ReactNode;
}

export const Sheet: React.FC<SheetProps> = ({
  title,
  subtitle,
  width = 540,
  backdrop,
  onClose,
  footer,
  bare = false,
  children
}) => {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus();
  }, []);

  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <motion.div
      className="sheet-scrim"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      {backdrop && <img className="sheet-backdrop" src={backdrop} alt="" />}
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`sheet glass ${bare ? 'sheet-bare' : ''}`}
        style={{ maxWidth: width }}
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.98 }}
        transition={{ type: 'spring', stiffness: 520, damping: 40, mass: 0.7 }}
      >
        <GlassLayers maxRim={24} frost={34} />
        {bare ? (
          children
        ) : (
          <>
            <header className="sheet-head">
              <div>
                <h2>{title}</h2>
                {subtitle && <p>{subtitle}</p>}
              </div>
              {onClose && <CloseButton onClick={onClose} />}
            </header>
            <div className="sheet-body scroll">{children}</div>
            {footer && <footer className="sheet-foot">{footer}</footer>}
          </>
        )}
      </motion.div>
    </motion.div>
  );
};

export const CloseButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" className="icon-btn icon-btn-fill" aria-label="Đóng" onClick={onClick}>
    <X size={15} strokeWidth={2.2} />
  </button>
);
