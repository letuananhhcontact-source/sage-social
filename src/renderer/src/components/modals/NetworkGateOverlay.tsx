import React from 'react';
import { motion } from 'motion/react';
import {
  FolderOpen,
  HardDrive,
  LogOut,
  Maximize2,
  Minimize2,
  Minus,
  RefreshCw,
  Unplug,
  WifiOff,
  X
} from 'lucide-react';
import type { NetworkGateState } from '@shared/types';

interface NetworkGateOverlayProps {
  gate: NetworkGateState;
  isMaximized?: boolean;
  onReconnect: () => Promise<void>;
  onBrowseNetworkFolder: () => Promise<void>;
  onSelectDriveRoot: (vaultPath: string) => Promise<void>;
  onSwitchToLocalMode: () => Promise<void>;
  onMinimize: () => void;
  onMaximizeToggle: () => void;
  onQuit: () => void;
}

export const NetworkGateOverlay: React.FC<NetworkGateOverlayProps> = ({
  gate,
  isMaximized = false,
  onReconnect,
  onBrowseNetworkFolder,
  onSelectDriveRoot,
  onSwitchToLocalMode,
  onMinimize,
  onMaximizeToggle,
  onQuit
}) => {
  const isChecking = gate.mode === 'checking';
  const isDisconnected = gate.mode === 'disconnected';
  const isStartupBlocked = gate.mode === 'startup-blocked';

  const accentColor = isChecking
    ? '#0284c7'
    : isDisconnected
      ? '#e11d48'
      : '#d97706';

  const networkDrives = gate.detectedDrives.filter((d) => d.isNetwork);

  const formatTime = (iso?: string): string => {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
      });
    } catch {
      return '';
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 190,
        display: 'flex',
        flexDirection: 'column',
        background:
          'radial-gradient(circle at 22% 18%, rgba(56, 189, 248, 0.16), transparent 46%), radial-gradient(circle at 80% 82%, rgba(244, 63, 94, 0.14), transparent 52%), color-mix(in srgb, var(--canvas-bg) 92%, transparent)',
        backdropFilter: 'blur(34px) saturate(165%)',
        WebkitBackdropFilter: 'blur(34px) saturate(165%)',
        color: 'var(--text-primary)'
      }}
    >
      {/* Top frameless window drag bar so window can always be moved, minimized, or closed */}
      <div
        style={
          {
            height: 44,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 14px 0 20px',
            WebkitAppRegion: 'drag',
            borderBottom: '1px solid var(--divider)',
            flexShrink: 0
          } as React.CSSProperties
        }
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 12.5,
            fontWeight: 600,
            color: 'var(--text-primary)',
            letterSpacing: '0.01em'
          }}
        >
          <span
            style={{
              width: 9,
              height: 9,
              borderRadius: 99,
              background: accentColor,
              boxShadow: `0 0 12px ${accentColor}`
            }}
          />
          <span>Sage Social — Network Drive Vault</span>
        </div>

        <div
          style={
            {
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              WebkitAppRegion: 'no-drag'
            } as React.CSSProperties
          }
        >
          <button
            type="button"
            className="glass-icon-btn"
            title="Thu nhỏ"
            onClick={onMinimize}
          >
            <Minus size={15} />
          </button>
          <button
            type="button"
            className="glass-icon-btn"
            title={isMaximized ? 'Khôi phục kích thước' : 'Phóng to'}
            onClick={onMaximizeToggle}
          >
            {isMaximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="glass-icon-btn danger"
            title="Thoát ứng dụng"
            onClick={onQuit}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Centered Liquid Glass Gate Card */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 28
        }}
      >
        <motion.div
          initial={false}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="liquid-glass-strong"
          style={{
            width: '100%',
            maxWidth: 560,
            borderRadius: 28,
            padding: '32px 34px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            textAlign: 'center',
            gap: 18
          }}
        >
          {/* Luminous Icon Emblem */}
          <div
            style={{
              width: 72,
              height: 72,
              borderRadius: 22,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: `radial-gradient(circle at 30% 25%, ${accentColor}38, ${accentColor}12 72%)`,
              border: `1px solid ${accentColor}55`,
              boxShadow: `0 0 36px ${accentColor}2e`,
              color: accentColor
            }}
          >
            {isChecking ? (
              <RefreshCw size={32} className="spin" />
            ) : isDisconnected ? (
              <Unplug size={32} />
            ) : (
              <WifiOff size={32} />
            )}
          </div>

          {/* Status Pill */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              padding: '5px 13px',
              borderRadius: 99,
              fontSize: 11.5,
              fontWeight: 700,
              letterSpacing: '0.06em',
              textTransform: 'uppercase',
              color: accentColor,
              background: `${accentColor}18`,
              border: `1px solid ${accentColor}44`
            }}
          >
            <span
              style={{
                width: 7,
                height: 7,
                borderRadius: 99,
                background: accentColor
              }}
            />
            <span>
              {isChecking
                ? 'Đang kết nối ổ Network'
                : isDisconnected
                  ? 'Disconnected — Mất kết nối'
                  : 'Lỗi kết nối ổ đĩa Network'}
            </span>
          </div>

          {/* Headline & Description */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h2
              style={{
                margin: 0,
                fontSize: 22,
                fontWeight: 750,
                color: 'var(--text-primary)',
                letterSpacing: '-0.02em'
              }}
            >
              {isChecking
                ? 'Đang kiểm tra ổ đĩa Network...'
                : isDisconnected
                  ? 'Mất kết nối đến ổ đĩa Network'
                  : 'Không thể mở ổ đĩa Network'}
            </h2>
            <p
              style={{
                margin: 0,
                fontSize: 13.5,
                lineHeight: 1.65,
                color: 'var(--text-secondary)',
                maxWidth: 468
              }}
            >
              {isChecking
                ? 'Đang xác minh kết nối đọc/ghi tới ổ đĩa mạng trước khi mở các tài khoản.'
                : isDisconnected
                  ? 'Ứng dụng đã tạm dừng phiên hiển thị để bảo vệ dữ liệu và không chạy sao lưu định kỳ lên ổ D hoặc ổ C. Hãy kết nối lại ổ đĩa Network rồi bấm Reconnect.'
                  : 'Không thể vào ứng dụng khi chưa kết nối được ổ đĩa Network. Khi ổ đĩa Network hoạt động trở lại, ứng dụng sẽ tự động kết nối và mở lại phiên làm việc.'}
            </p>
          </div>

          {/* Diagnostic Detail Box */}
          <div
            style={{
              width: '100%',
              borderRadius: 16,
              padding: '14px 16px',
              background: 'var(--input-bg)',
              border: '1px solid var(--divider)',
              textAlign: 'left',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 12.5
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <span style={{ color: 'var(--text-muted)' }}>Đường dẫn ổ Network</span>
              <code
                style={{
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-mono)',
                  fontSize: 12,
                  wordBreak: 'break-all',
                  textAlign: 'right'
                }}
              >
                {gate.networkPath || 'Chưa cấu hình'}
              </code>
            </div>

            {gate.reason && !isChecking && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ color: 'var(--text-muted)', flexShrink: 0 }}>Chi tiết</span>
                <span style={{ color: 'var(--status-err)', fontWeight: 500, textAlign: 'right' }}>
                  {gate.reason}
                </span>
              </div>
            )}

            {isDisconnected && gate.disconnectedAt && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ color: 'var(--text-muted)' }}>Thời điểm mất kết nối</span>
                <span style={{ color: 'var(--text-secondary)' }}>{formatTime(gate.disconnectedAt)}</span>
              </div>
            )}

            {gate.lastCheckedAt && !isChecking && (
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ color: 'var(--text-muted)' }}>Kiểm tra gần nhất</span>
                <span style={{ color: 'var(--text-secondary)' }}>{formatTime(gate.lastCheckedAt)}</span>
              </div>
            )}
          </div>

          {/* Startup auto-retry live indicator */}
          {isStartupBlocked && (
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                color: 'var(--text-secondary)'
              }}
            >
              <RefreshCw
                size={13}
                className={gate.retrying ? 'spin' : undefined}
                style={{ color: 'rgb(var(--platform-rgb))' }}
              />
              <span>
                {gate.retrying
                  ? 'Đang kiểm tra kết nối ổ đĩa Network...'
                  : 'Đang tự động chờ kết nối mỗi 4 giây — có kết nối sẽ tự vào ứng dụng'}
              </span>
            </div>
          )}

          {/* Quick-pick detected network drives (helpful if drive letter changed or first setup) */}
          {!isChecking && networkDrives.length > 0 && (
            <div
              style={{
                width: '100%',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                alignItems: 'center'
              }}
            >
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Ổ đĩa Network phát hiện trên máy:
              </span>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                {networkDrives.map((d) => {
                  const target = `${d.root.replace(/\\+$/, '')}\\SageSocialVault`;
                  return (
                    <button
                      key={d.letter}
                      type="button"
                      className="glass-btn"
                      onClick={() => onSelectDriveRoot(target)}
                      style={{ fontSize: 12, padding: '6px 12px' }}
                    >
                      <HardDrive size={13} />
                      <span>
                        {d.letter}: ({d.displayRoot})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          {!isChecking && (
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 10,
                justifyContent: 'center',
                marginTop: 4
              }}
            >
              <button
                type="button"
                className="glass-btn glass-btn-primary"
                disabled={gate.retrying}
                onClick={onReconnect}
                style={{ padding: '10px 22px', fontWeight: 650 }}
              >
                <RefreshCw size={15} className={gate.retrying ? 'spin' : undefined} />
                <span>
                  {gate.retrying
                    ? 'Đang kết nối lại...'
                    : isDisconnected
                      ? 'Kết nối lại (Reconnect)'
                      : 'Thử kết nối lại ngay'}
                </span>
              </button>

              <button
                type="button"
                className="glass-btn"
                onClick={onBrowseNetworkFolder}
                style={{ padding: '10px 16px' }}
              >
                <FolderOpen size={15} />
                <span>Chọn ổ đĩa Network</span>
              </button>

              <button
                type="button"
                className="glass-btn"
                onClick={onSwitchToLocalMode}
                style={{ padding: '10px 15px' }}
              >
                <HardDrive size={15} />
                <span>Dùng lưu cục bộ</span>
              </button>

              <button
                type="button"
                className="glass-btn glass-btn-danger"
                onClick={onQuit}
                style={{ padding: '10px 14px' }}
              >
                <LogOut size={15} />
                <span>Thoát</span>
              </button>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
};
