import React, { useEffect, useState } from 'react';
import {
  CloudUpload,
  Download,
  FolderOpen,
  HardDrive,
  History,
  Network,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react';
import { PLATFORMS } from '@shared/platforms';
import type {
  AccountRuntimeStatus,
  SocialAccount,
  VaultSnapshotInfo,
  VaultStatusSummary
} from '@shared/types';
import { PlatformIcon } from '../icons/PlatformIcons';
import { GlassModalFrame } from './GlassModalFrame';

interface VaultModalProps {
  accounts: SocialAccount[];
  statuses: Record<string, AccountRuntimeStatus>;
  vaultStatus: VaultStatusSummary;
  dataStoragePath: string;
  backdropDataUrl: string | null;
  onClose: () => void;
  onOpenDataFolder: () => Promise<void>;
  onOpenStorageSettings: () => void;
  onToggleNetworkVault: (enabled: boolean) => Promise<void>;
  onSetVaultPath: (path: string) => Promise<void>;
  onBrowseFolder: () => Promise<string | null>;
  onSyncAll: () => Promise<void>;
  onSyncAccount: (accountId: string) => Promise<void>;
  onImportFromVault: () => Promise<number>;
  onRestoreSnapshot: (accountId: string, snapshotId: string) => Promise<boolean>;
  onOpenVaultFolder: (subPath?: string) => Promise<void>;
}

export const VaultModal: React.FC<VaultModalProps> = ({
  accounts,
  statuses,
  vaultStatus,
  dataStoragePath,
  backdropDataUrl,
  onClose,
  onOpenDataFolder,
  onOpenStorageSettings,
  onToggleNetworkVault,
  onSetVaultPath,
  onBrowseFolder,
  onSyncAll,
  onSyncAccount,
  onImportFromVault,
  onRestoreSnapshot,
  onOpenVaultFolder
}) => {
  const [pathInput, setPathInput] = useState(vaultStatus.networkPath);
  const [savingPath, setSavingPath] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [importing, setImporting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [expandedAccountId, setExpandedAccountId] = useState<string | null>(null);
  const [snapshotsByAccount, setSnapshotsByAccount] = useState<Record<string, VaultSnapshotInfo[]>>(
    {}
  );
  const [loadingSnapshots, setLoadingSnapshots] = useState(false);

  useEffect(() => {
    setPathInput(vaultStatus.networkPath);
  }, [vaultStatus.networkPath]);

  const orderedAccounts = [...accounts].sort((a, b) => {
    if (a.platform === 'zalo' && b.platform !== 'zalo') return -1;
    if (b.platform === 'zalo' && a.platform !== 'zalo') return 1;
    return a.name.localeCompare(b.name);
  });

  const handleSavePath = async (targetPath: string): Promise<void> => {
    setSavingPath(true);
    setActionError(null);
    try {
      await onSetVaultPath(targetPath);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Không thể cập nhật đường dẫn ổ đĩa Network.'
      );
    } finally {
      setSavingPath(false);
    }
  };

  const handleToggleSnapshots = async (accountId: string): Promise<void> => {
    if (expandedAccountId === accountId) {
      setExpandedAccountId(null);
      return;
    }
    setExpandedAccountId(accountId);
    setLoadingSnapshots(true);
    setActionError(null);
    try {
      const list = await window.sageApi.listAccountSnapshots(accountId);
      setSnapshotsByAccount((prev) => ({ ...prev, [accountId]: list }));
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Không thể tải danh sách bản sao lưu.'
      );
    } finally {
      setLoadingSnapshots(false);
    }
  };

  return (
    <GlassModalFrame
      title="Lưu trữ cục bộ & Ổ đĩa Network Vault"
      subtitle="Quản lý nơi lưu dữ liệu trên ổ C:/D: và tùy chọn đồng bộ thêm lên ổ mạng LAN / NAS."
      maxWidth={740}
      backdropDataUrl={backdropDataUrl}
      onClose={onClose}
    >
      {actionError && (
        <div
          role="alert"
          style={{
            padding: '10px 14px',
            borderRadius: 12,
            background: 'rgba(239, 68, 68, 0.14)',
            border: '1px solid rgba(239, 68, 68, 0.4)',
            color: 'var(--status-err)',
            fontSize: 12.5,
            fontWeight: 550
          }}
        >
          {actionError}
        </div>
      )}

      {/* Active Local Storage Banner */}
      <div
        style={{
          padding: '13px 15px',
          borderRadius: 16,
          background: 'var(--glass-card-bg)',
          border: '1px solid var(--glass-card-border)',
          boxShadow: 'var(--glass-card-shadow)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 220, flex: 1 }}>
          <HardDrive size={20} style={{ color: 'var(--platform-accent-fg)', flexShrink: 0 }} />
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 650 }}>Thư mục lưu dữ liệu chính (Ổ đĩa cục bộ)</div>
            <div
              style={{
                fontSize: 12,
                fontFamily: 'var(--font-mono)',
                color: 'var(--text-secondary)',
                marginTop: 2,
                wordBreak: 'break-all'
              }}
            >
              {dataStoragePath || 'Chưa thiết lập'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 7, flexShrink: 0 }}>
          <button
            type="button"
            className="glass-btn"
            style={{ padding: '7px 11px', fontSize: 12 }}
            onClick={onOpenDataFolder}
          >
            <FolderOpen size={14} />
            <span>Mở thư mục</span>
          </button>
          <button
            type="button"
            className="glass-btn"
            style={{ padding: '7px 11px', fontSize: 12 }}
            onClick={() => {
              onClose();
              onOpenStorageSettings();
            }}
          >
            <Settings size={14} />
            <span>Đổi ổ C / D</span>
          </button>
        </div>
      </div>

      {/* Master Toggle for Optional Network Drive Vault */}
      <label
        style={{
          padding: '13px 15px',
          borderRadius: 16,
          background: vaultStatus.enabled ? 'var(--pill-accent-bg)' : 'var(--glass-card-bg)',
          border: vaultStatus.enabled
            ? '1px solid var(--pill-accent-border)'
            : '1px solid var(--glass-card-border)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
          cursor: 'pointer'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
          <Network size={20} style={{ color: 'var(--platform-accent-fg)', flexShrink: 0 }} />
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>
              Kích hoạt đồng bộ Ổ đĩa Network Vault (Tùy chọn)
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              {vaultStatus.enabled
                ? 'Đang bật — đồng bộ nguyên tử IndexedDB, phiên Zalo và file tải về lên ổ đĩa mạng.'
                : 'Đang tắt (mặc định) — toàn bộ dữ liệu hoạt động nhanh và ổn định ngay trên ổ đĩa cục bộ của bạn.'}
            </div>
          </div>
        </div>
        <input
          type="checkbox"
          disabled={toggling}
          checked={vaultStatus.enabled}
          onChange={async (e) => {
            setToggling(true);
            setActionError(null);
            try {
              await onToggleNetworkVault(e.target.checked);
            } catch (err) {
              setActionError(
                err instanceof Error ? err.message : 'Không thể thay đổi trạng thái ổ đĩa Network.'
              );
            } finally {
              setToggling(false);
            }
          }}
          style={{ width: 18, height: 18, accentColor: '#0068FF', cursor: 'pointer', flexShrink: 0 }}
        />
      </label>

      {vaultStatus.enabled && (
        <>
          {/* Connection Status Card */}
          <div
            style={{
              padding: '14px 16px',
              borderRadius: 18,
              background: vaultStatus.reachable
                ? 'rgba(34, 197, 94, 0.1)'
                : vaultStatus.configured
                  ? 'rgba(245, 158, 11, 0.12)'
                  : 'rgba(56, 189, 248, 0.1)',
              border: `1px solid ${
                vaultStatus.reachable
                  ? 'rgba(34, 197, 94, 0.34)'
                  : vaultStatus.configured
                    ? 'rgba(245, 158, 11, 0.36)'
                    : 'rgba(56, 189, 248, 0.34)'
              }`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              flexWrap: 'wrap'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 1, minWidth: 240 }}>
              {vaultStatus.reachable ? (
                <ShieldCheck size={24} style={{ color: 'var(--status-ok)', flexShrink: 0 }} />
              ) : (
                <ShieldAlert size={24} style={{ color: 'var(--status-warn)', flexShrink: 0 }} />
              )}
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 700 }}>
                  {vaultStatus.reachable
                    ? 'Ổ đĩa Network đang hoạt động ổn định'
                    : vaultStatus.configured
                      ? 'Ổ đĩa Network tạm ngắt kết nối'
                      : 'Chưa gắn đường dẫn ổ đĩa Network'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {vaultStatus.message}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              {vaultStatus.configured && (
                <button
                  type="button"
                  className="glass-btn"
                  style={{ padding: '8px 12px', fontSize: 12.5 }}
                  onClick={() => onOpenVaultFolder()}
                >
                  <FolderOpen size={15} />
                  <span>Mở thư mục</span>
                </button>
              )}
              <button
                type="button"
                className="glass-btn glass-btn-primary"
                style={{ padding: '8px 14px', fontSize: 12.5 }}
                disabled={!vaultStatus.configured || vaultStatus.state === 'syncing'}
                onClick={onSyncAll}
              >
                <CloudUpload size={15} className={vaultStatus.state === 'syncing' ? 'spin' : ''} />
                <span>{vaultStatus.state === 'syncing' ? 'Đang đồng bộ...' : 'Đồng bộ tất cả'}</span>
              </button>
            </div>
          </div>

          {/* Network Path Configuration */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ fontSize: 12.5, fontWeight: 650, color: 'var(--text-secondary)' }}>
              Đường dẫn thư mục Vault trên ổ đĩa Network (Hỗ trợ ổ map Z:\ hoặc UNC \\server\share)
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="glass-input"
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder="Ví dụ: Z:\SageSocialVault hoặc \\server\share\SageSocialVault"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
              />
              <button
                type="button"
                className="glass-btn"
                style={{ flexShrink: 0 }}
                onClick={async () => {
                  const picked = await onBrowseFolder();
                  if (picked) {
                    setPathInput(picked);
                    await handleSavePath(picked);
                  }
                }}
              >
                Chọn thư mục
              </button>
              <button
                type="button"
                className="glass-btn glass-btn-primary"
                style={{ flexShrink: 0 }}
                disabled={savingPath || !pathInput.trim()}
                onClick={() => handleSavePath(pathInput)}
              >
                {savingPath ? 'Đang kiểm tra...' : 'Áp dụng'}
              </button>
            </div>

            {/* Auto-detected Windows Network Drives */}
            {vaultStatus.detectedDrives.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 2 }}>
                {vaultStatus.detectedDrives.map((drive) => {
                  const suggested = `${drive.root.replace(/\\+$/, '')}\\SageSocialVault`;
                  return (
                    <button
                      key={drive.root}
                      type="button"
                      className="glass-btn"
                      style={{
                        padding: '6px 11px',
                        fontSize: 12,
                        borderRadius: 11,
                        borderColor:
                          pathInput.toLowerCase().startsWith(drive.root.toLowerCase())
                            ? 'rgba(56, 189, 248, 0.65)'
                            : undefined
                      }}
                      onClick={() => {
                        setPathInput(suggested);
                        handleSavePath(suggested);
                      }}
                    >
                      <HardDrive size={13} style={{ color: 'var(--status-sync)' }} />
                      <span>
                        {drive.root} ({drive.displayRoot})
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Cross-PC Account Import */}
            {vaultStatus.reachable && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '10px 14px',
                  borderRadius: 14,
                  background: 'var(--glass-card-bg)',
                  border: '1px solid var(--glass-card-border)',
                  boxShadow: 'var(--glass-card-shadow)'
                }}
              >
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Đang cài trên máy tính mới? Khôi phục toàn bộ tài khoản & phiên Zalo từ ổ Network:
                </span>
                <button
                  type="button"
                  className="glass-btn"
                  style={{ padding: '6px 12px', fontSize: 12, flexShrink: 0 }}
                  disabled={importing}
                  onClick={async () => {
                    setImporting(true);
                    setActionError(null);
                    try {
                      await onImportFromVault();
                    } catch (err) {
                      setActionError(
                        err instanceof Error ? err.message : 'Không thể nhập tài khoản từ Vault.'
                      );
                    } finally {
                      setImporting(false);
                    }
                  }}
                >
                  <Download size={13} />
                  <span>{importing ? 'Đang nhập...' : 'Nhập từ Vault'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Per-Account Sync & Rolling Snapshots */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <span style={{ fontSize: 13, fontWeight: 700 }}>
                Trạng thái bảo vệ tài khoản ({orderedAccounts.length})
              </span>
              <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Cơ chế ghi Staging → Xoay vòng Snapshot → Đổi tên nguyên tử
              </span>
            </div>

            {orderedAccounts.length === 0 ? (
              <div
                style={{
                  padding: 20,
                  borderRadius: 16,
                  textAlign: 'center',
                  fontSize: 13,
                  color: 'var(--text-muted)',
                  border: '1px dashed var(--divider)'
                }}
              >
                Chưa có tài khoản nào. Hãy thêm tài khoản Zalo / mạng xã hội để bắt đầu đồng bộ.
              </div>
            ) : (
              orderedAccounts.map((acc) => {
                const st = statuses[acc.id];
                const isExpanded = expandedAccountId === acc.id;
                const snaps = snapshotsByAccount[acc.id] || [];

                return (
                  <div
                    key={acc.id}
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
                        padding: '11px 14px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
                        <PlatformIcon platform={acc.platform} size={26} active />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span style={{ fontSize: 13.5, fontWeight: 650 }}>{acc.name}</span>
                            <span
                              style={{
                                fontSize: 10.5,
                                padding: '2px 7px',
                                borderRadius: 99,
                                background: 'var(--pill-neutral-bg)',
                                color: 'var(--text-secondary)'
                              }}
                            >
                              {PLATFORMS[acc.platform].name}
                            </span>
                            {acc.platform === 'zalo' && (
                              <span
                                style={{
                                  fontSize: 10.5,
                                  padding: '2px 7px',
                                  borderRadius: 99,
                                  background: 'var(--pill-accent-bg)',
                                  border: '1px solid var(--pill-accent-border)',
                                  color: 'var(--pill-accent-text)',
                                  fontWeight: 600
                                }}
                              >
                                Anti-Logout
                              </span>
                            )}
                          </div>
                          <div
                            style={{
                              fontSize: 11.5,
                              color: 'var(--text-muted)',
                              marginTop: 3,
                              display: 'flex',
                              gap: 10,
                              flexWrap: 'wrap'
                            }}
                          >
                            <span>DB Chat: {formatBytes(st?.chatDbBytes || 0)}</span>
                            <span>Media Network: {formatBytes(st?.mediaBytes || 0)}</span>
                            <span>
                              Đồng bộ cuối:{' '}
                              {st?.lastSyncedAt || acc.lastSyncedAt
                                ? formatTime(st?.lastSyncedAt || acc.lastSyncedAt!)
                                : 'Chưa đồng bộ'}
                            </span>
                          </div>
                          {st?.hasConflict && (
                            <div style={{ fontSize: 11.5, color: 'var(--status-warn)', marginTop: 3 }}>
                              Cảnh báo: Máy "{st.conflictOwner}" cũng đang mở hồ sơ này trên ổ Network.
                            </div>
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="glass-btn"
                          style={{ padding: '6px 10px', fontSize: 12 }}
                          onClick={() => handleToggleSnapshots(acc.id)}
                        >
                          <History size={13} />
                          <span>Bản lưu</span>
                        </button>
                        <button
                          type="button"
                          className="glass-btn"
                          style={{ padding: '6px 10px', fontSize: 12 }}
                          disabled={!vaultStatus.configured || st?.syncState === 'syncing'}
                          onClick={() => onSyncAccount(acc.id)}
                        >
                          <RefreshCw size={13} className={st?.syncState === 'syncing' ? 'spin' : ''} />
                          <span>Sync</span>
                        </button>
                      </div>
                    </div>

                    {/* Rolling Snapshot List */}
                    {isExpanded && (
                      <div
                        style={{
                          padding: '10px 14px 12px',
                          borderTop: '1px solid var(--divider)',
                          background: 'var(--glass-drawer-bg)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 7
                        }}
                      >
                        <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
                          Các mốc sao lưu xoay vòng trên ổ đĩa Network
                        </div>
                        {loadingSnapshots ? (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            Đang tải danh sách bản sao lưu...
                          </div>
                        ) : snaps.length === 0 ? (
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            Chưa có bản sao lưu lịch sử nào (bản lưu cũ sẽ tự tạo sau lần đồng bộ kế tiếp).
                          </div>
                        ) : (
                          snaps.map((snap) => (
                            <div
                              key={snap.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '7px 10px',
                                borderRadius: 11,
                                background: 'var(--glass-card-bg)',
                                border: '1px solid var(--glass-card-border)',
                                fontSize: 12
                              }}
                            >
                              <div>
                                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 600 }}>
                                  Rev #{snap.revision}
                                </span>{' '}
                                <span style={{ color: 'var(--text-secondary)' }}>
                                  • {formatTime(snap.createdAt)} • {formatBytes(snap.sizeBytes)} •{' '}
                                  {snap.machineName}
                                </span>
                              </div>
                              <button
                                type="button"
                                className="glass-btn"
                                style={{ padding: '5px 10px', fontSize: 11.5 }}
                                onClick={() => onRestoreSnapshot(acc.id, snap.id)}
                              >
                                <RotateCcw size={12} />
                                <span>Khôi phục</span>
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </GlassModalFrame>
  );
};

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx <= 1 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit'
  });
}
