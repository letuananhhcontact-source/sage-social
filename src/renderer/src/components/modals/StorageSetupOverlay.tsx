import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  HardDrive,
  Maximize2,
  Minimize2,
  Minus,
  Network,
  RefreshCw,
  X
} from 'lucide-react';
import type {
  ConfigureStorageInput,
  ConfigureStorageResult,
  StorageSetupState
} from '@shared/types';
import { SageBrandIcon } from '../icons/PlatformIcons';

interface StorageSetupOverlayProps {
  setup: StorageSetupState;
  isMaximized?: boolean;
  onComplete: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
  onBrowseLocalFolder: () => Promise<string | null>;
  onBrowseNetworkFolder: () => Promise<string | null>;
  onRefreshDrives: () => Promise<void>;
  onMinimize: () => void;
  onMaximizeToggle: () => void;
  onQuit: () => void;
}

export const StorageSetupOverlay: React.FC<StorageSetupOverlayProps> = ({
  setup,
  isMaximized = false,
  onComplete,
  onBrowseLocalFolder,
  onBrowseNetworkFolder,
  onRefreshDrives,
  onMinimize,
  onMaximizeToggle,
  onQuit
}) => {
  const [selectedPath, setSelectedPath] = useState<string>(setup.currentDataPath || '');
  const [networkEnabled, setNetworkEnabled] = useState(false);
  const [networkExpanded, setNetworkExpanded] = useState(false);
  const [networkPath, setNetworkPath] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prioritize Drive C: and Drive D: prominently, while also supporting additional fixed disks
  const displayDrives = useMemo(() => {
    return setup.localDrives;
  }, [setup.localDrives]);

  // Auto-select recommended drive (Drive D: if available & writable, else Drive C:) on first detection
  useEffect(() => {
    if (selectedPath) return;
    if (displayDrives.length === 0) return;
    const rec =
      displayDrives.find((d) => d.recommended && d.writable) ||
      displayDrives.find((d) => d.writable) ||
      displayDrives[0];
    if (rec) {
      setSelectedPath(rec.suggestedPath);
    }
  }, [displayDrives, selectedPath]);

  const handleSubmit = async (): Promise<void> => {
    if (!selectedPath.trim()) {
      setError('Vui lòng chọn ổ đĩa C:, ổ đĩa D: hoặc một thư mục lưu dữ liệu.');
      return;
    }
    if (networkEnabled && !networkPath.trim()) {
      setError('Vui lòng chọn thư mục trên ổ đĩa Network hoặc tắt tùy chọn đồng bộ Network.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const result = await onComplete({
        dataStoragePath: selectedPath.trim(),
        migrateExisting: false,
        networkVaultEnabled: networkEnabled,
        networkVaultPath: networkEnabled ? networkPath.trim() : ''
      });
      if (!result.success) {
        setError(result.error || 'Không thể khởi tạo thư mục lưu dữ liệu.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đã xảy ra lỗi khi lưu cấu hình lưu trữ.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 195,
        display: 'flex',
        flexDirection: 'column',
        background:
          'radial-gradient(circle at 20% 16%, rgba(37, 99, 235, 0.18), transparent 46%), radial-gradient(circle at 82% 84%, rgba(56, 189, 248, 0.15), transparent 52%), color-mix(in srgb, var(--canvas-bg) 93%, transparent)',
        backdropFilter: 'blur(34px) saturate(165%)',
        WebkitBackdropFilter: 'blur(34px) saturate(165%)',
        color: 'var(--text-primary)'
      }}
    >
      {/* Frameless Window Header */}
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
            fontWeight: 650,
            color: 'var(--text-primary)'
          }}
        >
          <SageBrandIcon size={20} />
          <span>Sage Social — Thiết lập lưu trữ lần đầu</span>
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
          <button type="button" className="glass-icon-btn" title="Thu nhỏ" onClick={onMinimize}>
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

      {/* Centered Liquid Glass Setup Card */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          overflowY: 'auto'
        }}
      >
        <motion.div
          initial={false}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          className="liquid-glass-strong"
          style={{
            width: '100%',
            maxWidth: 660,
            borderRadius: 28,
            padding: '28px 32px',
            display: 'flex',
            flexDirection: 'column',
            gap: 18
          }}
        >
          {/* Header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div
              style={{
                width: 58,
                height: 58,
                borderRadius: 18,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(29, 78, 216, 0.14)',
                border: '1px solid var(--pill-accent-border)',
                flexShrink: 0
              }}
            >
              <SageBrandIcon size={40} />
            </div>
            <div>
              <h1
                style={{
                  margin: 0,
                  fontSize: 21,
                  fontWeight: 750,
                  letterSpacing: '-0.02em',
                  color: 'var(--text-primary)'
                }}
              >
                Chọn nơi lưu dữ liệu Sage Social
              </h1>
              <p
                style={{
                  margin: '5px 0 0',
                  fontSize: 13,
                  lineHeight: 1.55,
                  color: 'var(--text-secondary)'
                }}
              >
                Chọn <strong>ổ C:</strong> hoặc <strong>ổ D:</strong> trên máy tính để lưu phiên đăng
                nhập, lịch sử chat Zalo và dữ liệu các tài khoản. Bạn có thể đổi lại bất cứ lúc nào
                trong <strong>Cài đặt</strong>.
              </p>
            </div>
          </div>

          {setup.reason && (
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 14,
                background: 'rgba(245, 158, 11, 0.14)',
                border: '1px solid rgba(245, 158, 11, 0.38)',
                color: 'var(--status-warn)',
                fontSize: 12.5,
                lineHeight: 1.5
              }}
            >
              {setup.reason}
            </div>
          )}

          {/* Local Drive Picker Cards (C:, D:, ...) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <span style={{ fontSize: 12.5, fontWeight: 650, color: 'var(--text-secondary)' }}>
                Ổ đĩa trên máy tính (Ổ C / Ổ D)
              </span>
              <button
                type="button"
                className="glass-btn"
                style={{ padding: '4px 10px', fontSize: 11.5 }}
                disabled={refreshing}
                onClick={async () => {
                  setRefreshing(true);
                  try {
                    await onRefreshDrives();
                  } finally {
                    setRefreshing(false);
                  }
                }}
              >
                <RefreshCw size={12} className={refreshing ? 'spin' : undefined} />
                <span>Quét lại ổ đĩa</span>
              </button>
            </div>

            {displayDrives.length === 0 ? (
              <div
                style={{
                  padding: '16px',
                  borderRadius: 16,
                  background: 'var(--glass-card-bg)',
                  border: '1px solid var(--glass-card-border)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  fontSize: 13,
                  color: 'var(--text-secondary)'
                }}
              >
                <RefreshCw size={15} className="spin" />
                <span>Đang phát hiện ổ đĩa C: / D: trên máy tính...</span>
              </div>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns:
                    displayDrives.length === 1
                      ? '1fr'
                      : 'repeat(auto-fit, minmax(250px, 1fr))',
                  gap: 10
                }}
              >
                {displayDrives.map((drive) => {
                  const isSelected =
                    selectedPath.trim().toLowerCase() === drive.suggestedPath.toLowerCase();
                  const usedPct =
                    drive.totalBytes > 0
                      ? Math.min(
                          100,
                          Math.max(
                            4,
                            Math.round(((drive.totalBytes - drive.freeBytes) / drive.totalBytes) * 100)
                          )
                        )
                      : 0;

                  return (
                    <button
                      key={drive.letter}
                      type="button"
                      disabled={!drive.writable}
                      onClick={() => {
                        setSelectedPath(drive.suggestedPath);
                        setError(null);
                      }}
                      style={{
                        textAlign: 'left',
                        cursor: drive.writable ? 'pointer' : 'not-allowed',
                        opacity: drive.writable ? 1 : 0.55,
                        padding: '14px 15px',
                        borderRadius: 18,
                        background: isSelected ? 'var(--pill-accent-bg)' : 'var(--glass-card-bg)',
                        border: isSelected
                          ? '1.5px solid #2563eb'
                          : '1px solid var(--glass-card-border)',
                        boxShadow: isSelected
                          ? '0 8px 24px rgba(37, 99, 235, 0.2)'
                          : 'var(--glass-card-shadow)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                        transition: 'border-color 0.16s ease, background 0.16s ease'
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
                          <div
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: 11,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              background: isSelected
                                ? 'linear-gradient(135deg, #1d4ed8, #3b82f6)'
                                : 'var(--pill-neutral-bg)',
                              color: isSelected ? '#fff' : 'var(--text-primary)'
                            }}
                          >
                            <HardDrive size={17} />
                          </div>
                          <div>
                            <div
                              style={{
                                fontSize: 14,
                                fontWeight: 700,
                                color: 'var(--text-primary)',
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6
                              }}
                            >
                              <span>
                                Ổ {drive.letter}:{drive.label ? ` (${drive.label})` : ''}
                              </span>
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                              {drive.totalBytes > 0
                                ? `Còn trống ${formatSpace(drive.freeBytes)} / ${formatSpace(drive.totalBytes)}`
                                : drive.writable
                                  ? 'Sẵn sàng lưu trữ'
                                  : 'Không có quyền ghi'}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {drive.recommended && (
                            <span
                              style={{
                                fontSize: 10.5,
                                fontWeight: 700,
                                padding: '2px 7px',
                                borderRadius: 99,
                                background: 'var(--pill-accent-bg)',
                                border: '1px solid var(--pill-accent-border)',
                                color: 'var(--pill-accent-text)'
                              }}
                            >
                              Khuyên dùng
                            </span>
                          )}
                          {isSelected && (
                            <span
                              style={{
                                width: 20,
                                height: 20,
                                borderRadius: 99,
                                background: '#2563eb',
                                color: '#fff',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                              }}
                            >
                              <Check size={12} strokeWidth={3} />
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Capacity bar */}
                      {drive.totalBytes > 0 && (
                        <div
                          style={{
                            width: '100%',
                            height: 5,
                            borderRadius: 99,
                            background: 'var(--divider)',
                            overflow: 'hidden'
                          }}
                        >
                          <div
                            style={{
                              width: `${usedPct}%`,
                              height: '100%',
                              borderRadius: 99,
                              background:
                                usedPct > 88
                                  ? '#f59e0b'
                                  : isSelected
                                    ? 'linear-gradient(90deg, #1d4ed8, #38bdf8)'
                                    : 'rgba(148, 163, 184, 0.65)'
                            }}
                          />
                        </div>
                      )}

                      <div
                        style={{
                          fontSize: 11.5,
                          fontFamily: 'var(--font-mono)',
                          color: 'var(--text-muted)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                        title={drive.suggestedPath}
                      >
                        {drive.suggestedPath}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Selected Folder Path + Custom Folder Picker */}
            <div style={{ display: 'flex', gap: 8, marginTop: 2 }}>
              <input
                type="text"
                className="glass-input"
                value={selectedPath}
                onChange={(e) => {
                  setSelectedPath(e.target.value);
                  setError(null);
                }}
                placeholder="Ví dụ: D:\SageSocialData hoặc C:\Users\TenBan\SageSocialData"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
              <button
                type="button"
                className="glass-btn"
                style={{ flexShrink: 0 }}
                onClick={async () => {
                  const picked = await onBrowseLocalFolder();
                  if (picked) {
                    setSelectedPath(picked);
                    setError(null);
                  }
                }}
              >
                <FolderOpen size={15} />
                <span>Chọn thư mục khác</span>
              </button>
            </div>
          </div>

          {/* Optional Network Drive Vault (OFF & Collapsed by Default) */}
          <div
            style={{
              borderRadius: 16,
              background: 'var(--glass-card-bg)',
              border: '1px solid var(--glass-card-border)',
              boxShadow: 'var(--glass-card-shadow)',
              overflow: 'hidden'
            }}
          >
            <div
              style={{
                padding: '12px 14px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10
              }}
            >
              <button
                type="button"
                onClick={() => setNetworkExpanded((prev) => !prev)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: 'var(--text-primary)',
                  cursor: 'pointer',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  textAlign: 'left',
                  flex: 1
                }}
              >
                {networkExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                <Network size={15} style={{ color: 'var(--text-secondary)', flexShrink: 0 }} />
                <div>
                  <div style={{ fontSize: 12.8, fontWeight: 650 }}>
                    Tùy chọn nâng cao: Đồng bộ thêm lên Ổ đĩa Network (NAS / LAN)
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 1 }}>
                    Mặc định tắt — bạn có thể bật sau trong Cài đặt nếu muốn sao lưu qua mạng nội bộ.
                  </div>
                </div>
              </button>

              <input
                type="checkbox"
                checked={networkEnabled}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setNetworkEnabled(checked);
                  if (checked) setNetworkExpanded(true);
                  setError(null);
                }}
                aria-label="Bật đồng bộ Ổ đĩa Network"
                style={{ width: 17, height: 17, accentColor: '#2563eb', cursor: 'pointer', flexShrink: 0 }}
              />
            </div>

            {networkExpanded && (
              <div
                style={{
                  padding: '12px 14px 14px',
                  borderTop: '1px solid var(--divider)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  opacity: networkEnabled ? 1 : 0.72
                }}
              >
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="text"
                    className="glass-input"
                    disabled={!networkEnabled}
                    value={networkPath}
                    onChange={(e) => {
                      setNetworkPath(e.target.value);
                      setError(null);
                    }}
                    placeholder="Ví dụ: Z:\SageSocialVault hoặc \\server\share\SageSocialVault"
                    style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
                  />
                  <button
                    type="button"
                    className="glass-btn"
                    disabled={!networkEnabled}
                    style={{ flexShrink: 0, fontSize: 12 }}
                    onClick={async () => {
                      const picked = await onBrowseNetworkFolder();
                      if (picked) {
                        setNetworkPath(picked);
                        setError(null);
                      }
                    }}
                  >
                    Chọn ổ Network
                  </button>
                </div>

                {setup.networkDrives.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {setup.networkDrives.map((nd) => {
                      const target = `${nd.root.replace(/\\+$/, '')}\\SageSocialVault`;
                      return (
                        <button
                          key={nd.root}
                          type="button"
                          className="glass-btn"
                          style={{ padding: '5px 10px', fontSize: 11.5 }}
                          onClick={() => {
                            setNetworkEnabled(true);
                            setNetworkPath(target);
                            setError(null);
                          }}
                        >
                          <HardDrive size={12} />
                          <span>
                            {nd.letter}: ({nd.displayRoot})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              style={{
                padding: '10px 14px',
                borderRadius: 12,
                background: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid rgba(239, 68, 68, 0.38)',
                color: 'var(--status-err)',
                fontSize: 12.5,
                fontWeight: 550
              }}
            >
              {error}
            </div>
          )}

          {/* Primary Action */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              paddingTop: 2
            }}
          >
            <span style={{ fontSize: 11.8, color: 'var(--text-muted)' }}>
              Dữ liệu tài khoản hoàn toàn tách biệt — không cần Sandboxie.
            </span>
            <button
              type="button"
              className="glass-btn glass-btn-primary"
              disabled={submitting || !selectedPath.trim()}
              onClick={handleSubmit}
              style={{ padding: '11px 22px', fontSize: 13.5, fontWeight: 650, flexShrink: 0 }}
            >
              {submitting ? (
                <>
                  <RefreshCw size={15} className="spin" />
                  <span>Đang khởi tạo...</span>
                </>
              ) : (
                <span>Bắt đầu sử dụng Sage Social</span>
              )}
            </button>
          </div>
        </motion.div>
      </div>
    </div>
  );
};

function formatSpace(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 GB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1024) {
    return `${(gb / 1024).toFixed(1)} TB`;
  }
  return `${gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)} GB`;
}
