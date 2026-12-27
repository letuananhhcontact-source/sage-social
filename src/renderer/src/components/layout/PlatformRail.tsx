import React, { useCallback, useEffect, useRef } from 'react';
import { motion } from 'motion/react';
import { HardDrive, Plus, Settings, ShieldAlert, ShieldCheck, RefreshCw } from 'lucide-react';
import { PLATFORM_ORDER, PLATFORMS } from '@shared/platforms';
import type {
  AccountRuntimeStatus,
  PlatformId,
  SocialAccount,
  VaultStatusSummary
} from '@shared/types';
import { PlatformIcon, SageBrandIcon } from '../icons/PlatformIcons';
import {
  LiquidSlidingGroup,
  type LiquidStretchIntensity
} from '../liquid/LiquidSlidingGroup';

interface PlatformRailProps {
  activePlatform: PlatformId;
  accounts: SocialAccount[];
  statuses: Record<string, AccountRuntimeStatus>;
  vaultStatus: VaultStatusSummary;
  stretchIntensity: LiquidStretchIntensity;
  onSelectPlatform: (platform: PlatformId) => void;
  onOpenAddAccount: () => void;
  onOpenVault: () => void;
  onOpenSettings: () => void;
}

export const PlatformRail: React.FC<PlatformRailProps> = ({
  activePlatform,
  accounts,
  statuses,
  vaultStatus,
  stretchIntensity,
  onSelectPlatform,
  onOpenAddAccount,
  onOpenVault,
  onOpenSettings
}) => {
  const revealRectRef = useRef<DOMRect | null>(null);
  const revealRafRef = useRef<number>(0);
  const revealPointRef = useRef<{ el: HTMLElement; x: number; y: number } | null>(null);

  useEffect(() => {
    return () => {
      if (revealRafRef.current) cancelAnimationFrame(revealRafRef.current);
    };
  }, []);

  const handleRevealEnter = useCallback((e: React.PointerEvent<HTMLElement>) => {
    revealRectRef.current = e.currentTarget.getBoundingClientRect();
  }, []);

  const handleRevealLeave = useCallback(() => {
    revealRectRef.current = null;
    if (revealRafRef.current) {
      cancelAnimationFrame(revealRafRef.current);
      revealRafRef.current = 0;
    }
    revealPointRef.current = null;
  }, []);

  const handleRevealMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const rect = revealRectRef.current || e.currentTarget.getBoundingClientRect();
    revealRectRef.current = rect;
    revealPointRef.current = {
      el: e.currentTarget,
      x: Math.round(e.clientX - rect.left),
      y: Math.round(e.clientY - rect.top)
    };
    if (!revealRafRef.current) {
      revealRafRef.current = requestAnimationFrame(() => {
        revealRafRef.current = 0;
        const pt = revealPointRef.current;
        if (!pt) return;
        pt.el.style.setProperty('--mx', `${pt.x}px`);
        pt.el.style.setProperty('--my', `${pt.y}px`);
      });
    }
  }, []);

  const getPlatformStats = (platform: PlatformId) => {
    const list = accounts.filter((a) => a.platform === platform);
    let unread = 0;
    for (const acc of list) {
      unread += statuses[acc.id]?.unreadCount || 0;
    }
    return { count: list.length, unread };
  };

  const renderVaultOrb = () => {
    if (!vaultStatus.enabled) {
      return {
        color: 'var(--platform-accent-fg)',
        icon: <HardDrive size={18} />,
        tooltip: vaultStatus.message || 'Quản lý nơi lưu dữ liệu & Ổ đĩa Network (tùy chọn)'
      };
    }
    switch (vaultStatus.state) {
      case 'syncing':
        return {
          color: 'var(--status-sync)',
          icon: <RefreshCw size={18} className="spin" />,
          tooltip: 'Đang đồng bộ dữ liệu Zalo lên ổ đĩa Network...'
        };
      case 'synced':
        return {
          color: 'var(--status-ok)',
          icon: <ShieldCheck size={18} />,
          tooltip: `Ổ đĩa Network đã kết nối: ${vaultStatus.networkPath}`
        };
      case 'offline':
      case 'error':
      case 'conflict':
        return {
          color: 'var(--status-warn)',
          icon: <ShieldAlert size={18} />,
          tooltip: vaultStatus.message
        };
      default:
        return {
          color: 'var(--status-sync)',
          icon: <HardDrive size={18} />,
          tooltip: vaultStatus.message || 'Cấu hình ổ đĩa Network lưu dữ liệu chat Zalo'
        };
    }
  };

  const vaultOrb = renderVaultOrb();

  return (
    <aside
      className="shell-rail liquid-glass reveal-surface drag-region"
      onPointerEnter={handleRevealEnter}
      onPointerMove={handleRevealMove}
      onPointerLeave={handleRevealLeave}
    >
      {/* Brand Flip Persona Emblem */}
      <div
        title="Sage Social — Đa tài khoản không cần Sandboxie"
        style={{
          position: 'relative',
          zIndex: 2,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          paddingTop: 2,
          paddingBottom: 4,
          filter: 'drop-shadow(0 6px 14px rgba(29, 78, 216, 0.36))'
        }}
      >
        <SageBrandIcon size={38} />
      </div>

      <div
        style={{
          width: 30,
          height: 1,
          background: 'var(--divider)',
          flexShrink: 0,
          position: 'relative',
          zIndex: 2
        }}
      />

      {/* Platform Switcher with Continuous Vertical Sliding Liquid Lens */}
      <LiquidSlidingGroup
        activeId={activePlatform}
        axis="vertical"
        radius={18}
        stretchIntensity={stretchIntensity}
        className="no-drag"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
          width: '100%',
          alignItems: 'center',
          padding: '2px 0',
          zIndex: 2
        }}
      >
        {PLATFORM_ORDER.map((platform) => {
          const def = PLATFORMS[platform];
          const isActive = activePlatform === platform;
          const { count, unread } = getPlatformStats(platform);

          return (
            <button
              key={platform}
              type="button"
              data-liquid-id={platform}
              onClick={() => onSelectPlatform(platform)}
              title={`${def.name}${count > 0 ? ` (${count} tài khoản)` : ''}`}
              style={{
                position: 'relative',
                zIndex: 2,
                width: 60,
                height: 60,
                borderRadius: 18,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                transition: 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)'
              }}
            >
              {/* Windows 11 Fluent left-edge glowing active pill indicator (cleanly outside glass rim) */}
              {isActive && (
                <motion.span
                  layoutId="rail-fluent-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 32 }}
                  style={{
                    position: 'absolute',
                    left: -6,
                    top: '50%',
                    marginTop: -10,
                    width: 3,
                    height: 20,
                    borderRadius: 99,
                    background: `linear-gradient(180deg, var(--rail-indicator-top), ${def.accentHex})`,
                    boxShadow: `0 0 10px rgba(${def.accentRgb}, 0.92)`
                  }}
                />
              )}

              {/* Crisp 34x34 studio brand icon with opposite-corner badges (zero crowding or text overlap) */}
              <div
                style={{
                  position: 'relative',
                  width: 34,
                  height: 34,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transform: isActive ? 'scale(1.06) translateY(-1px)' : 'scale(0.96)',
                  transition: 'transform 0.26s cubic-bezier(0.22, 1, 0.36, 1)',
                  filter: isActive
                    ? `drop-shadow(0 5px 12px rgba(${def.accentRgb}, 0.45))`
                    : 'var(--icon-inactive-shadow)'
                }}
              >
                <PlatformIcon platform={platform} size={34} active={isActive} />

                {/* Account count badge docked cleanly at bottom-left corner of icon */}
                {count > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      left: -5,
                      bottom: -4,
                      minWidth: 15,
                      height: 15,
                      padding: '0 3.5px',
                      borderRadius: 99,
                      fontSize: 9,
                      fontWeight: 750,
                      fontVariantNumeric: 'tabular-nums',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: isActive ? def.accentHex : 'var(--badge-inactive-bg)',
                      color: isActive ? '#ffffff' : 'var(--badge-inactive-text)',
                      border: isActive
                        ? '1.5px solid var(--badge-ring-bg)'
                        : '1.5px solid var(--badge-inactive-border)',
                      boxShadow: isActive
                        ? `0 2px 6px rgba(${def.accentRgb}, 0.45)`
                        : 'var(--badge-inactive-shadow)',
                      lineHeight: 1
                    }}
                  >
                    {count}
                  </span>
                )}

                {/* Unread notification capsule docked cleanly at top-right corner of icon */}
                {unread > 0 && (
                  <span
                    style={{
                      position: 'absolute',
                      top: -5,
                      right: -6,
                      minWidth: 16,
                      height: 16,
                      padding: '0 4px',
                      borderRadius: 99,
                      fontSize: 9.2,
                      fontWeight: 750,
                      fontVariantNumeric: 'tabular-nums',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      background: 'linear-gradient(135deg, #ff3b30 0%, #ff5e3a 100%)',
                      color: '#fff',
                      boxShadow: '0 3px 9px rgba(255, 59, 48, 0.55)',
                      border: '1.5px solid var(--badge-ring-bg)',
                      lineHeight: 1
                    }}
                  >
                    {unread > 99 ? '99+' : unread}
                  </span>
                )}
              </div>

              {/* Clean micro-label — guaranteed clear of badges */}
              <span
                style={{
                  fontSize: 10,
                  fontWeight: isActive ? 700 : 550,
                  letterSpacing: '0.02em',
                  lineHeight: 1,
                  color: isActive ? 'var(--text-primary)' : 'var(--text-muted)'
                }}
              >
                {def.shortName}
              </span>
            </button>
          );
        })}
      </LiquidSlidingGroup>

      {/* Bottom Utility Dock */}
      <div
        className="no-drag"
        style={{
          marginTop: 'auto',
          position: 'relative',
          zIndex: 2,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 8,
          width: '100%'
        }}
      >
        <div
          style={{
            width: 30,
            height: 1,
            background: 'var(--divider)',
            marginBottom: 2
          }}
        />

        {/* Network Drive Vault Status Orb */}
        <button
          type="button"
          data-testid="vault-button"
          onClick={onOpenVault}
          title={vaultOrb.tooltip}
          className="rail-dock-btn"
          style={{ color: vaultOrb.color }}
        >
          {vaultOrb.icon}
          <span
            className={vaultStatus.state === 'syncing' ? 'pulse-dot' : undefined}
            style={{
              position: 'absolute',
              top: 6,
              right: 6,
              width: 7,
              height: 7,
              borderRadius: 99,
              background: vaultOrb.color,
              boxShadow: `0 0 8px ${vaultOrb.color}`
            }}
          />
        </button>

        {/* Quick Add Account */}
        <button
          type="button"
          onClick={onOpenAddAccount}
          title="Thêm tài khoản mới"
          className="rail-dock-btn"
        >
          <Plus size={18} />
        </button>

        {/* Settings */}
        <button
          type="button"
          onClick={onOpenSettings}
          title="Cài đặt Sage Social"
          className="rail-dock-btn"
        >
          <Settings size={17} />
        </button>
      </div>
    </aside>
  );
};
