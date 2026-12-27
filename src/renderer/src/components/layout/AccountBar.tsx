import React, { useCallback, useEffect, useRef } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CloudUpload,
  ExternalLink,
  Maximize2,
  Minimize2,
  Minus,
  Moon,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  X
} from 'lucide-react';
import { PLATFORMS } from '@shared/platforms';
import type {
  AccountRuntimeStatus,
  PlatformId,
  SocialAccount,
  ThemeMode,
  VaultStatusSummary
} from '@shared/types';
import {
  LiquidSlidingGroup,
  type LiquidStretchIntensity
} from '../liquid/LiquidSlidingGroup';

interface AccountBarProps {
  activePlatform: PlatformId;
  platformAccounts: SocialAccount[];
  activeAccountId: string | null;
  statuses: Record<string, AccountRuntimeStatus>;
  vaultStatus: VaultStatusSummary;
  theme: ThemeMode;
  stretchIntensity: LiquidStretchIntensity;
  isMaximized: boolean;
  onSelectAccount: (accountId: string) => void;
  onOpenAddAccount: () => void;
  onEditAccount: (account: SocialAccount) => void;
  onToggleMute: (account: SocialAccount) => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onToggleFind: () => void;
  onToggleNativeDetach: (accountId: string) => void;
  onRestartNativeZalo: (accountId: string) => void;
  onCloseExternalZalo: () => void;
  onSyncNow: () => void;
  onToggleTheme: () => void;
  onMinimize: () => void;
  onMaximizeToggle: () => void;
  onClose: () => void;
}

export const AccountBar: React.FC<AccountBarProps> = ({
  activePlatform,
  platformAccounts,
  activeAccountId,
  statuses,
  vaultStatus,
  theme,
  stretchIntensity,
  isMaximized,
  onSelectAccount,
  onOpenAddAccount,
  onEditAccount,
  onToggleMute,
  onBack,
  onForward,
  onReload,
  onToggleFind,
  onToggleNativeDetach,
  onRestartNativeZalo,
  onCloseExternalZalo,
  onSyncNow,
  onToggleTheme,
  onMinimize,
  onMaximizeToggle,
  onClose
}) => {
  const platformDef = PLATFORMS[activePlatform];
  const activeAccount = platformAccounts.find((a) => a.id === activeAccountId) || null;
  const activeStatus = activeAccount ? statuses[activeAccount.id] : undefined;
  const isActiveNativeZalo = Boolean(
    activeAccount && activeAccount.platform === 'zalo' && activeAccount.variantId === 'zalo-native'
  );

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

  return (
    <header
      className="shell-topbar liquid-glass reveal-surface drag-region"
      onPointerEnter={handleRevealEnter}
      onPointerMove={handleRevealMove}
      onPointerLeave={handleRevealLeave}
    >
      {/* Left: Platform Badge + Horizontal Continuous Sliding Account Switcher */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          minWidth: 0,
          flex: 1,
          height: '100%'
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            paddingRight: 10,
            borderRight: '1px solid var(--divider)',
            flexShrink: 0
          }}
        >
          <span
            style={{
              width: 8,
              height: 8,
              borderRadius: 99,
              background: platformDef.accentHex,
              boxShadow: `0 0 10px rgba(${platformDef.accentRgb}, 0.85)`
            }}
          />
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 700,
              letterSpacing: '-0.01em',
              color: 'var(--text-primary)'
            }}
          >
            {platformDef.name}
          </span>
        </div>

        {/* Account Tabs Strip inside Recessed iOS 26 Glass Track with Capsule Liquid Lens */}
        <div
          className="no-drag no-scrollbar"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            overflowX: 'auto',
            overflowY: 'hidden',
            minWidth: 0,
            padding: '3px 2px'
          }}
        >
          {platformAccounts.length > 0 ? (
            <div className="liquid-track">
              <LiquidSlidingGroup
                activeId={activeAccountId}
                axis="horizontal"
                radius={999}
                stretchIntensity={stretchIntensity}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3
                }}
              >
                {platformAccounts.map((acc) => {
                  const isActive = acc.id === activeAccountId;
                  const st = statuses[acc.id];
                  const unread = st?.unreadCount || 0;
                  const initials = getAccountInitials(acc.name);

                  return (
                    <div
                      key={acc.id}
                      data-liquid-id={acc.id}
                      role="tab"
                      tabIndex={0}
                      aria-selected={isActive}
                      onClick={() => onSelectAccount(acc.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectAccount(acc.id);
                        }
                      }}
                      style={{
                        position: 'relative',
                        zIndex: 2,
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 7,
                        height: 32,
                        padding: isActive ? '0 8px 0 5px' : '0 11px 0 5px',
                        borderRadius: 999,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        transition: 'color 0.2s ease'
                      }}
                    >
                      {/* Circular Luminous Avatar Token */}
                      <span
                        style={{
                          width: 22,
                          height: 22,
                          borderRadius: 999,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: 9.8,
                          fontWeight: 750,
                          color: '#fff',
                          background: `linear-gradient(145deg, ${acc.accentColor}, rgba(${platformDef.accentRgb}, 0.92))`,
                          boxShadow: isActive
                            ? `0 2px 8px ${acc.accentColor}66, inset 0 1px 0 rgba(255,255,255,0.45)`
                            : 'inset 0 1px 0 rgba(255,255,255,0.28)',
                          flexShrink: 0
                        }}
                      >
                        {initials}
                      </span>

                      <span
                        style={{
                          fontSize: 12.6,
                          fontWeight: isActive ? 650 : 500,
                          color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
                          maxWidth: 150,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis'
                        }}
                      >
                        {acc.name}
                      </span>

                      {/* Sync status dot for Zalo accounts when Network Vault is enabled */}
                      {vaultStatus.enabled && acc.platform === 'zalo' && st && (
                        <span
                          title={
                            st.syncState === 'synced'
                              ? 'Đã lưu dữ liệu chat Zalo lên ổ đĩa Network'
                              : st.syncState === 'syncing'
                                ? 'Đang đồng bộ lên ổ đĩa Network...'
                                : st.syncState === 'offline'
                                  ? 'Đang bảo vệ cục bộ (ổ Network tạm ngắt)'
                                  : 'Chưa cấu hình ổ đĩa Network'
                          }
                          style={{
                            width: 6.5,
                            height: 6.5,
                            borderRadius: 99,
                            background:
                              st.syncState === 'synced'
                                ? 'var(--status-ok)'
                                : st.syncState === 'syncing'
                                  ? 'var(--status-sync)'
                                  : st.syncState === 'offline' || st.syncState === 'conflict'
                                    ? 'var(--status-warn)'
                                    : 'rgba(148,163,184,0.5)',
                            boxShadow:
                              st.syncState === 'synced'
                                ? '0 0 8px rgba(34, 197, 94, 0.72)'
                                : 'none',
                            flexShrink: 0
                          }}
                        />
                      )}

                      {/* Unread badge */}
                      {unread > 0 && (
                        <span
                          style={{
                            minWidth: 17,
                            height: 17,
                            padding: '0 4.5px',
                            borderRadius: 99,
                            fontSize: 9.8,
                            fontWeight: 750,
                            background: 'linear-gradient(135deg, #ff3b30 0%, #ff5e3a 100%)',
                            color: '#fff',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}

                      {/* Quick Edit trigger on active account */}
                      {isActive && (
                        <button
                          type="button"
                          className="lens-action-btn"
                          title="Cấu hình tài khoản (Tên, Proxy, Keep-alive...)"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditAccount(acc);
                          }}
                        >
                          <SlidersHorizontal size={11.5} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </LiquidSlidingGroup>
            </div>
          ) : (
            <span style={{ fontSize: 12.5, color: 'var(--text-muted)', paddingLeft: 4 }}>
              Chưa có tài khoản {platformDef.name} nào
            </span>
          )}

          {/* Add Account Capsule Pill */}
          <button
            type="button"
            onClick={onOpenAddAccount}
            title={`Thêm tài khoản ${platformDef.name} mới (không cần Sandboxie)`}
            className="glass-btn"
            style={{
              height: 34,
              padding: '0 13px',
              borderRadius: 999,
              fontSize: 12,
              gap: 5,
              flexShrink: 0
            }}
          >
            <Plus size={14} />
            <span>Thêm</span>
          </button>
        </div>
      </div>

      {/* Right: Browser Navigation, Network Sync, Theme, Frameless Window Controls */}
      <div
        className="no-drag"
        style={{
          position: 'relative',
          zIndex: 2,
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          flexShrink: 0
        }}
      >
        {activeAccount && isActiveNativeZalo && (
          <>
            {activeStatus?.zaloSyncConfirmStalled && (
              <button
                type="button"
                className="glass-btn"
                style={{
                  height: 30,
                  padding: '0 10px',
                  fontSize: 11.5,
                  borderRadius: 99,
                  background: 'rgba(245, 158, 11, 0.24)',
                  borderColor: 'rgba(245, 158, 11, 0.55)',
                  color: theme === 'dark' ? '#fde68a' : '#92400e',
                  marginRight: 4
                }}
                onClick={() => onRestartNativeZalo(activeAccount.id)}
                title="Đã bấm Đồng bộ trên điện thoại nhưng máy tính chưa nhận (socket Zalo bị treo)? Nhấn để nối lại socket ngay — không bị đăng xuất"
              >
                Treo đồng bộ? Nối lại Zalo
              </button>
            )}
            {activeStatus?.externalDuplicateZalo && (
              <button
                type="button"
                className="glass-btn"
                style={{
                  height: 30,
                  padding: '0 10px',
                  fontSize: 11.5,
                  borderRadius: 99,
                  background: 'rgba(245, 158, 11, 0.22)',
                  borderColor: 'rgba(245, 158, 11, 0.55)',
                  color: theme === 'dark' ? '#fde68a' : '#92400e',
                  marginRight: 4
                }}
                onClick={onCloseExternalZalo}
                title="Đóng ứng dụng Zalo PC bên ngoài đang chạy trùng tài khoản để hết lỗi treo Đang gửi"
              >
                Đóng Zalo trùng bên ngoài
              </button>
            )}
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                padding: '4px 9px',
                borderRadius: 99,
                background: 'var(--pill-accent-bg)',
                border: '1px solid var(--pill-accent-border)',
                color: 'var(--pill-accent-text)',
                marginRight: 4
              }}
              title="Đang chạy ứng dụng Zalo PC chính chủ (Zalo.exe) độc lập"
            >
              Zalo PC App
            </span>
            <button
              type="button"
              className="glass-icon-btn"
              onClick={() => onToggleNativeDetach(activeAccount.id)}
              title={
                activeStatus?.nativeDetached
                  ? 'Ghép lại cửa sổ Zalo PC vào khung Liquid Glass'
                  : 'Tách cửa sổ Zalo PC ra ngoài'
              }
            >
              <ExternalLink size={15} />
            </button>
            <button
              type="button"
              className="glass-icon-btn"
              onClick={() => onRestartNativeZalo(activeAccount.id)}
              title="Khởi động lại ứng dụng Zalo PC này"
            >
              <RefreshCw size={15} className={activeStatus?.loading ? 'spin' : ''} />
            </button>
          </>
        )}

        {activeAccount && !isActiveNativeZalo && (
          <>
            <button
              type="button"
              className="glass-icon-btn"
              disabled={!activeStatus?.canGoBack}
              onClick={onBack}
              title="Quay lại"
            >
              <ArrowLeft size={15} />
            </button>
            <button
              type="button"
              className="glass-icon-btn"
              disabled={!activeStatus?.canGoForward}
              onClick={onForward}
              title="Tiến tới"
            >
              <ArrowRight size={15} />
            </button>
            <button
              type="button"
              className="glass-icon-btn"
              onClick={onReload}
              title="Tải lại (Ctrl+R)"
            >
              <RefreshCw size={15} className={activeStatus?.loading ? 'spin' : ''} />
            </button>
            <button
              type="button"
              className="glass-icon-btn"
              onClick={() => onToggleMute(activeAccount)}
              title={activeAccount.muted ? 'Bật âm thanh tài khoản này' : 'Tắt tiếng tài khoản này'}
            >
              {activeAccount.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            <button
              type="button"
              className="glass-icon-btn"
              onClick={onToggleFind}
              title="Tìm trong trang (Ctrl+F)"
            >
              <Search size={15} />
            </button>
          </>
        )}

        <div
          style={{
            width: 1,
            height: 20,
            background: 'var(--divider)',
            margin: '0 4px'
          }}
        />

        {/* Quick Storage / Optional Network Sync */}
        <button
          type="button"
          className="glass-icon-btn"
          onClick={onSyncNow}
          title={
            vaultStatus.enabled && vaultStatus.configured
              ? 'Đồng bộ ngay toàn bộ phiên & lịch sử Zalo lên ổ đĩa Network'
              : 'Quản lý nơi lưu dữ liệu (Ổ C/D) & Ổ đĩa Network tùy chọn'
          }
          style={{
            color: !vaultStatus.enabled
              ? 'var(--text-secondary)'
              : vaultStatus.state === 'syncing'
                ? 'var(--status-sync)'
                : vaultStatus.state === 'synced'
                  ? 'var(--status-ok)'
                  : vaultStatus.state === 'offline'
                    ? 'var(--status-warn)'
                    : 'var(--text-secondary)'
          }}
        >
          <CloudUpload size={16} className={vaultStatus.state === 'syncing' ? 'spin' : ''} />
        </button>

        {/* Theme Switch */}
        <button
          type="button"
          className="glass-icon-btn"
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Chuyển sang Liquid Glass Sáng' : 'Chuyển sang Liquid Glass Tối'}
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        <div
          style={{
            width: 1,
            height: 20,
            background: 'var(--divider)',
            margin: '0 4px'
          }}
        />

        {/* Window Controls */}
        <button
          type="button"
          className="glass-icon-btn"
          onClick={onMinimize}
          title="Thu nhỏ"
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          className="glass-icon-btn"
          onClick={onMaximizeToggle}
          title={isMaximized ? 'Khôi phục kích thước' : 'Phóng to'}
        >
          {isMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
        </button>
        <button
          type="button"
          className="glass-icon-btn danger"
          onClick={onClose}
          title="Đóng cửa sổ (ẩn xuống khay hệ thống để giữ Zalo luôn kết nối)"
        >
          <X size={16} />
        </button>
      </div>
    </header>
  );
};

function getAccountInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'AC';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
