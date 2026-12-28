import React from 'react';
import { X } from 'lucide-react';

interface BannerProps {
  icon: React.ReactNode;
  children: React.ReactNode;
  action?: { label: string; busy?: boolean; onClick: () => void };
  onDismiss?: () => void;
}

/** Sits between the toolbar and the account view, which stays usable underneath it. */
export const Banner: React.FC<BannerProps> = ({ icon, children, action, onDismiss }) => (
  <div className="banner" role="status">
    <span className="banner-icon">{icon}</span>
    <p>{children}</p>
    {action && (
      <button type="button" className="btn btn-small" disabled={action.busy} onClick={action.onClick}>
        {action.label}
      </button>
    )}
    {onDismiss && (
      <button type="button" className="icon-btn" aria-label="Ẩn thông báo" onClick={onDismiss}>
        <X size={14} />
      </button>
    )}
  </div>
);
