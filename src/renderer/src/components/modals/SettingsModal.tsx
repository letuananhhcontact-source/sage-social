import React, { useEffect, useState } from 'react';
import {
  Check,
  FolderOpen,
  HardDrive,
  Keyboard,
  Moon,
  Network,
  RefreshCw,
  Sliders,
  Sparkles,
  Sun,
  Terminal
} from 'lucide-react';
import type {
  AppSettings,
  ConfigureStorageInput,
  ConfigureStorageResult,
  LocalDriveOption,
  ThemeMode,
  ZaloInstallInfo
} from '@shared/types';
import {
  LiquidSlidingGroup,
  type LiquidStretchIntensity
} from '../liquid/LiquidSlidingGroup';
import { GlassModalFrame } from './GlassModalFrame';

type SettingsTab = 'appearance' | 'storage' | 'behavior' | 'shortcuts';

interface SettingsModalProps {
  settings: AppSettings;
  localDrives: LocalDriveOption[];
  zaloInstall: ZaloInstallInfo;
  appVersion: string;
  chromiumVersion: string;
  backdropDataUrl: string | null;
  initialTab?: SettingsTab;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onConfigureStorage: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
  onBrowseLocalFolder: () => Promise<string | null>;
  onOpenDataFolder: () => Promise<void>;
  onRefreshLocalDrives: () => Promise<void>;
  onToggleNetworkVault: (enabled: boolean) => Promise<void>;
  onBrowseZaloExe: () => Promise<void>;
  onRedetectZaloExe: () => Promise<void>;
  onOpenVault: () => void;
  onOpenDevTools: () => void;
}

const TABS: { id: SettingsTab; label: string }[] = [
  { id: 'appearance', label: 'Giao diện & Hiệu ứng' },
  { id: 'storage', label: 'Lưu trữ & Network' },
  { id: 'behavior', label: 'Hành vi ứng dụng' },
  { id: 'shortcuts', label: 'Phím tắt' }
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  localDrives,
  zaloInstall,
  appVersion,
  chromiumVersion,
  backdropDataUrl,
  initialTab = 'appearance',
  onClose,
  onUpdateSettings,
  onConfigureStorage,
  onBrowseLocalFolder,
  onOpenDataFolder,
  onRefreshLocalDrives,
  onToggleNetworkVault,
  onBrowseZaloExe,
  onRedetectZaloExe,
  onOpenVault,
  onOpenDevTools
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [storagePathDraft, setStoragePathDraft] = useState(settings.dataStoragePath);
  const [migrateExisting, setMigrateExisting] = useState(true);
  const [applyingStorage, setApplyingStorage] = useState(false);
  const [togglingNetwork, setTogglingNetwork] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [storageSuccess, setStorageSuccess] = useState<string | null>(null);

  useEffect(() => {
    setStoragePathDraft(settings.dataStoragePath);
  }, [settings.dataStoragePath]);

  const pathChanged =
    Boolean(storagePathDraft.trim()) &&
    storagePathDraft.trim().toLowerCase() !== (settings.dataStoragePath || '').trim().toLowerCase();

  const handleApplyStoragePath = async (): Promise<void> => {
    if (!storagePathDraft.trim()) return;
    setApplyingStorage(true);
    setStorageError(null);
    setStorageSuccess(null);
    try {
      const res = await onConfigureStorage({
        dataStoragePath: storagePathDraft.trim(),
        migrateExisting
      });
      if (res.success) {
        setStorageSuccess(
          res.migratedFiles > 0
            ? `Đã chuyển ${res.migratedFiles} tệp dữ liệu sang ${res.dataStoragePath}`
            : `Đã đổi nơi lưu dữ liệu sang ${res.dataStoragePath}`
        );
      } else {
        setStorageError(res.error || 'Không thể đổi thư mục lưu dữ liệu.');
      }
    } catch (err) {
      setStorageError(
        err instanceof Error ? err.message : 'Không thể đổi thư mục lưu dữ liệu.'
      );
    } finally {
      setApplyingStorage(false);
    }
  };

  return (
    <GlassModalFrame
      title="Cài đặt Sage Social"
      subtitle={`Phiên bản v${appVersion} • Chromium ${chromiumVersion} • Đa tài khoản không cần Sandboxie`}
      maxWidth={660}
      backdropDataUrl={backdropDataUrl}
      onClose={onClose}
    >
      {/* Continuous Sliding Liquid Glass Tabs */}
      <LiquidSlidingGroup
        activeId={activeTab}
        axis="horizontal"
        radius={13}
        stretchIntensity={settings.liquidStretchIntensity}
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 5,
          padding: 4,
          borderRadius: 17,
          background: 'var(--glass-subtrack-bg)',
          boxShadow: 'var(--glass-subtrack-shadow)',
          border: '1px solid var(--divider)'
        }}
      >
        {TABS.map((t) => {
          const active = t.id === activeTab;
          return (
            <button
              key={t.id}
              type="button"
              data-liquid-id={t.id}
              onClick={() => setActiveTab(t.id)}
              style={{
                position: 'relative',
                zIndex: 2,
                border: 'none',
                background: 'transparent',
                cursor: 'pointer',
                padding: '9px 8px',
                borderRadius: 13,
                fontSize: 12.5,
                fontWeight: active ? 650 : 500,
                color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                whiteSpace: 'nowrap'
              }}
            >
              {t.label}
            </button>
          );
        })}
      </LiquidSlidingGroup>

      {/* Tab Content */}
      {activeTab === 'appearance' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Theme Switch with Sliding Liquid Droplet */}
          <SettingBlock
            icon={<Sparkles size={16} />}
            title="Chủ đề Liquid Glass"
            desc="Kính lỏng khúc xạ ánh sáng tự động đổi sắc theo nền tảng đang dùng."
          >
            <LiquidSlidingGroup
              activeId={settings.theme}
              axis="horizontal"
              radius={12}
              stretchIntensity={settings.liquidStretchIntensity}
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 6,
                padding: 4,
                borderRadius: 15,
                background: 'var(--glass-subtrack-bg)',
                boxShadow: 'var(--glass-subtrack-shadow)',
                border: '1px solid var(--divider)'
              }}
            >
              {(
                [
                  { id: 'dark' as ThemeMode, label: 'Tối • Obsidian Aurora', icon: <Moon size={14} /> },
                  { id: 'light' as ThemeMode, label: 'Sáng • Crystal Frost', icon: <Sun size={14} /> }
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-liquid-id={opt.id}
                  onClick={() => onUpdateSettings({ theme: opt.id })}
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    padding: '9px 12px',
                    borderRadius: 12,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    fontSize: 12.5,
                    fontWeight: settings.theme === opt.id ? 650 : 500,
                    color:
                      settings.theme === opt.id ? 'var(--text-primary)' : 'var(--text-secondary)'
                  }}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              ))}
            </LiquidSlidingGroup>
          </SettingBlock>

          {/* Liquid Slide Elastic Intensity */}
          <SettingBlock
            icon={<Sliders size={16} />}
            title="Độ đàn hồi hiệu ứng di chuyển Liquid Lens"
            desc="Điều chỉnh độ kéo giãn giọt kính khi trượt liên tục giữa các nút nền tảng & tài khoản."
          >
            <LiquidSlidingGroup
              activeId={settings.liquidStretchIntensity}
              axis="horizontal"
              radius={12}
              stretchIntensity={settings.liquidStretchIntensity}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: 6,
                padding: 4,
                borderRadius: 15,
                background: 'var(--glass-subtrack-bg)',
                boxShadow: 'var(--glass-subtrack-shadow)',
                border: '1px solid var(--divider)'
              }}
            >
              {(
                [
                  { id: 'subtle' as LiquidStretchIntensity, label: 'Nhẹ nhàng' },
                  { id: 'fluid' as LiquidStretchIntensity, label: 'Mượt (Khuyên dùng)' },
                  { id: 'vivid' as LiquidStretchIntensity, label: 'Sống động' }
                ]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-liquid-id={opt.id}
                  onClick={() => onUpdateSettings({ liquidStretchIntensity: opt.id })}
                  style={{
                    position: 'relative',
                    zIndex: 2,
                    border: 'none',
                    background: 'transparent',
                    cursor: 'pointer',
                    padding: '9px 10px',
                    borderRadius: 12,
                    fontSize: 12.5,
                    fontWeight: settings.liquidStretchIntensity === opt.id ? 650 : 500,
                    color:
                      settings.liquidStretchIntensity === opt.id
                        ? 'var(--text-primary)'
                        : 'var(--text-secondary)'
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </LiquidSlidingGroup>
          </SettingBlock>
        </div>
      )}

      {activeTab === 'storage' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Local Storage Drive Relocation Card (Drive C: / D: / Custom) */}
          <SettingBlock
            icon={<HardDrive size={16} />}
            title="Vị trí lưu dữ liệu cục bộ (Ổ C / Ổ D / Tùy chỉnh)"
            desc="Toàn bộ phiên đăng nhập, dữ liệu tài khoản và lịch sử chat Zalo được lưu tại thư mục này. Bạn có thể chuyển đổi giữa ổ C: và ổ D: bất cứ lúc nào."
          >
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                className="glass-input"
                value={storagePathDraft}
                onChange={(e) => {
                  setStoragePathDraft(e.target.value);
                  setStorageError(null);
                  setStorageSuccess(null);
                }}
                placeholder="Ví dụ: D:\SageSocialData hoặc C:\Users\TenBan\SageSocialData"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 12 }}
              />
              <button
                type="button"
                className="glass-btn"
                style={{ flexShrink: 0, padding: '8px 11px', fontSize: 12 }}
                onClick={async () => {
                  const picked = await onBrowseLocalFolder();
                  if (picked) {
                    setStoragePathDraft(picked);
                    setStorageError(null);
                    setStorageSuccess(null);
                  }
                }}
              >
                <FolderOpen size={14} />
                <span>Chọn thư mục</span>
              </button>
              <button
                type="button"
                className="glass-btn"
                style={{ flexShrink: 0, padding: '8px 11px', fontSize: 12 }}
                title="Mở thư mục dữ liệu hiện tại trong Explorer"
                onClick={onOpenDataFolder}
              >
                Mở
              </button>
            </div>

            {/* Quick Local Drive Pills (C:, D:, ...) */}
            {localDrives.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, alignItems: 'center' }}>
                {localDrives.map((drive) => {
                  const active =
                    storagePathDraft.trim().toLowerCase() === drive.suggestedPath.toLowerCase();
                  return (
                    <button
                      key={drive.letter}
                      type="button"
                      className="glass-btn"
                      disabled={!drive.writable}
                      onClick={() => {
                        setStoragePathDraft(drive.suggestedPath);
                        setStorageError(null);
                        setStorageSuccess(null);
                      }}
                      style={{
                        padding: '6px 11px',
                        fontSize: 12,
                        borderColor: active ? '#2563eb' : undefined,
                        background: active ? 'var(--pill-accent-bg)' : undefined
                      }}
                    >
                      <HardDrive size={13} />
                      <span>
                        Ổ {drive.letter}: ({formatSpace(drive.freeBytes)} trống)
                      </span>
                      {active && <Check size={12} />}
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="glass-btn"
                  style={{ padding: '6px 9px', fontSize: 11.5 }}
                  onClick={onRefreshLocalDrives}
                  title="Quét lại ổ đĩa cục bộ"
                >
                  <RefreshCw size={12} />
                </button>
              </div>
            )}

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                fontSize: 12,
                color: 'var(--text-secondary)',
                cursor: 'pointer'
              }}
            >
              <input
                type="checkbox"
                checked={migrateExisting}
                onChange={(e) => setMigrateExisting(e.target.checked)}
                style={{ width: 15, height: 15, accentColor: '#2563eb' }}
              />
              <span>
                Tự động sao chép dữ liệu tài khoản & lịch sử chat hiện có sang thư mục mới
              </span>
            </label>

            {storageError && (
              <div
                role="alert"
                style={{
                  padding: '8px 12px',
                  borderRadius: 11,
                  background: 'rgba(239, 68, 68, 0.14)',
                  border: '1px solid rgba(239, 68, 68, 0.36)',
                  color: 'var(--status-err)',
                  fontSize: 12
                }}
              >
                {storageError}
              </div>
            )}

            {storageSuccess && (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 11,
                  background: 'rgba(34, 197, 94, 0.14)',
                  border: '1px solid rgba(34, 197, 94, 0.36)',
                  color: 'var(--status-ok)',
                  fontSize: 12,
                  fontWeight: 600
                }}
              >
                {storageSuccess}
              </div>
            )}

            {pathChanged && (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="glass-btn glass-btn-primary"
                  disabled={applyingStorage}
                  onClick={handleApplyStoragePath}
                  style={{ padding: '8px 16px', fontSize: 12.5 }}
                >
                  {applyingStorage ? (
                    <>
                      <RefreshCw size={14} className="spin" />
                      <span>Đang chuyển dữ liệu...</span>
                    </>
                  ) : (
                    <span>Áp dụng vị trí lưu mới</span>
                  )}
                </button>
              </div>
            )}
          </SettingBlock>

          {/* Optional Network Drive Vault Section (Disabled by Default) */}
          <div
            style={{
              padding: '14px 15px',
              borderRadius: 18,
              background: 'var(--glass-card-bg)',
              border: '1px solid var(--glass-card-border)',
              boxShadow: 'var(--glass-card-shadow)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12
            }}
          >
            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 14,
                cursor: 'pointer'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <Network size={16} style={{ color: 'var(--platform-accent-fg)', marginTop: 2 }} />
                <div>
                  <div style={{ fontSize: 13.5, fontWeight: 650 }}>
                    Đồng bộ thêm lên Ổ đĩa Network Vault (Tùy chọn)
                  </div>
                  <div style={{ fontSize: 11.8, color: 'var(--text-muted)', marginTop: 2 }}>
                    Mặc định TẮT. Bật khi bạn có ổ mạng LAN / NAS và muốn đồng bộ phiên Zalo, bản
                    sao lưu xoay vòng & file tải về giữa nhiều máy tính.
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                disabled={togglingNetwork}
                checked={settings.networkVaultEnabled}
                onChange={async (e) => {
                  const next = e.target.checked;
                  setTogglingNetwork(true);
                  try {
                    await onToggleNetworkVault(next);
                  } finally {
                    setTogglingNetwork(false);
                  }
                }}
                style={{ width: 18, height: 18, accentColor: '#0068FF', cursor: 'pointer', flexShrink: 0 }}
              />
            </label>

            {settings.networkVaultEnabled && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 4 }}>
                <ToggleRow
                  title="Chạy trực tiếp ZaloData trên ổ đĩa Network (Chế độ SMB — thử nghiệm)"
                  desc="Mặc định TẮT (khuyên dùng): SQLite của Zalo PC chạy ổn định trên ổ cục bộ bạn đã chọn, ảnh/file nhận về lưu lên ổ Network và DB chat tự đồng bộ định kỳ để tránh khóa SQLite WAL qua SMB."
                  checked={settings.directNetworkZalo === true}
                  onChange={(val) => onUpdateSettings({ directNetworkZalo: val })}
                />

                <ToggleRow
                  title="Lưu trực tiếp file & ảnh tải về lên ổ đĩa Network"
                  desc="Mọi tài liệu, hình ảnh tải xuống từ Zalo / Telegram / Facebook sẽ lưu gọn theo tháng vào thư mục media trên ổ mạng."
                  checked={settings.saveDownloadsToNetwork}
                  onChange={(val) => onUpdateSettings({ saveDownloadsToNetwork: val })}
                />

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      background: 'var(--glass-drawer-bg)',
                      border: '1px solid var(--divider)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7
                    }}
                  >
                    <label style={{ fontSize: 12, fontWeight: 600 }}>
                      Chu kỳ tự động sao lưu (phút)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      className="glass-input"
                      value={settings.autoSyncIntervalMinutes}
                      onChange={(e) =>
                        onUpdateSettings({
                          autoSyncIntervalMinutes: Math.max(1, Number(e.target.value) || 5)
                        })
                      }
                    />
                  </div>

                  <div
                    style={{
                      padding: 12,
                      borderRadius: 14,
                      background: 'var(--glass-drawer-bg)',
                      border: '1px solid var(--divider)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 7
                    }}
                  >
                    <label style={{ fontSize: 12, fontWeight: 600 }}>
                      Số bản Snapshot dự phòng / tài khoản
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      className="glass-input"
                      value={settings.maxSnapshotsPerAccount}
                      onChange={(e) =>
                        onUpdateSettings({
                          maxSnapshotsPerAccount: Math.max(1, Number(e.target.value) || 5)
                        })
                      }
                    />
                  </div>
                </div>

                <button
                  type="button"
                  className="glass-btn glass-btn-primary"
                  onClick={() => {
                    onClose();
                    onOpenVault();
                  }}
                >
                  Mở bảng điều khiển Ổ đĩa Network Vault
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'behavior' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <ToggleRow
            title="Thu nhỏ xuống Khay hệ thống (System Tray) khi đóng cửa sổ"
            desc="Giữ Zalo & Telegram chạy nền liên tục để không mất kết nối và nhận tin nhắn tức thì."
            checked={settings.minimizeToTray}
            onChange={(val) => onUpdateSettings({ minimizeToTray: val })}
          />
          <ToggleRow
            title="Mở liên kết bên ngoài bằng trình duyệt mặc định"
            desc="Các cửa sổ đăng nhập OAuth, 2FA và gọi thoại/video vẫn mở ngay bên trong ứng dụng."
            checked={settings.openExternalLinksInBrowser}
            onChange={(val) => onUpdateSettings({ openExternalLinksInBrowser: val })}
          />
          <div
            style={{
              padding: '13px 15px',
              borderRadius: 16,
              background: 'rgba(0, 104, 255, 0.08)',
              border: '1px solid var(--pill-accent-border)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 650 }}>
                  Ứng dụng Zalo PC chính chủ (Zalo.exe)
                </div>
                <div
                  style={{
                    fontSize: 11.5,
                    color: 'var(--text-muted)',
                    fontFamily: 'var(--font-mono)',
                    marginTop: 3,
                    wordBreak: 'break-all'
                  }}
                >
                  {zaloInstall.found
                    ? `${zaloInstall.versionLabel} • ${zaloInstall.executablePath}`
                    : 'Chưa tìm thấy Zalo.exe trên hệ thống'}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button
                  type="button"
                  className="glass-btn"
                  style={{ padding: '7px 11px', fontSize: 12 }}
                  onClick={onRedetectZaloExe}
                >
                  Quét lại
                </button>
                <button
                  type="button"
                  className="glass-btn glass-btn-primary"
                  style={{ padding: '7px 11px', fontSize: 12 }}
                  onClick={onBrowseZaloExe}
                >
                  Chọn Zalo.exe
                </button>
              </div>
            </div>
          </div>

          <div
            style={{
              padding: '12px 14px',
              borderRadius: 16,
              background: 'var(--glass-card-bg)',
              border: '1px solid var(--glass-card-border)',
              boxShadow: 'var(--glass-card-shadow)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <div>
              <div style={{ fontSize: 13, fontWeight: 650 }}>Chẩn đoán kỹ thuật (DevTools)</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 2 }}>
                Mở Chromium DevTools cho tài khoản đang hiển thị để kiểm tra kết nối / media.
              </div>
            </div>
            <button type="button" className="glass-btn" onClick={onOpenDevTools}>
              <Terminal size={14} />
              <span>Mở DevTools</span>
            </button>
          </div>
        </div>
      )}

      {activeTab === 'shortcuts' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <Keyboard size={16} style={{ color: 'var(--text-secondary)' }} />
            <span style={{ fontSize: 13, fontWeight: 650 }}>Phím tắt điều hướng nhanh</span>
          </div>
          {[
            ['Ctrl + 1 .. 5', 'Chuyển nhanh giữa Zalo, Facebook, Instagram, LinkedIn, Telegram'],
            ['Ctrl + Tab', 'Chuyển tuần tự các tài khoản trong nền tảng hiện tại'],
            ['Ctrl + N', 'Thêm tài khoản mới'],
            ['Ctrl + F', 'Tìm kiếm nội dung trong trang hiện tại'],
            ['Ctrl + R', 'Tải lại trang tài khoản hiện tại'],
            ['Ctrl + (+) / (-) / 0', 'Phóng to / Thu nhỏ / Đặt lại tỷ lệ hiển thị'],
            ['Ctrl + ,', 'Mở Cài đặt']
          ].map(([keys, label]) => (
            <div
              key={keys}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '9px 13px',
                borderRadius: 12,
                background: 'var(--glass-card-bg)',
                border: '1px solid var(--glass-card-border)',
                boxShadow: 'var(--glass-card-shadow)',
                fontSize: 12.5
              }}
            >
              <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
              <kbd
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: 11.5,
                  padding: '3px 8px',
                  borderRadius: 8,
                  background: 'var(--kbd-bg)',
                  border: '1px solid var(--kbd-border)',
                  boxShadow: 'var(--kbd-shadow)',
                  color: 'var(--text-primary)'
                }}
              >
                {keys}
              </kbd>
            </div>
          ))}
        </div>
      )}
    </GlassModalFrame>
  );
};

const SettingBlock: React.FC<{
  icon: React.ReactNode;
  title: string;
  desc: string;
  children: React.ReactNode;
}> = ({ icon, title, desc, children }) => (
  <div
    style={{
      padding: 15,
      borderRadius: 18,
      background: 'var(--glass-card-bg)',
      border: '1px solid var(--glass-card-border)',
      boxShadow: 'var(--glass-card-shadow)',
      display: 'flex',
      flexDirection: 'column',
      gap: 12
    }}
  >
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
      <div style={{ color: 'var(--platform-accent-fg)', marginTop: 2 }}>{icon}</div>
      <div>
        <div style={{ fontSize: 13.5, fontWeight: 650 }}>{title}</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{desc}</div>
      </div>
    </div>
    {children}
  </div>
);

const ToggleRow: React.FC<{
  title: string;
  desc: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}> = ({ title, desc, checked, onChange }) => (
  <label
    style={{
      padding: '13px 15px',
      borderRadius: 16,
      background: 'var(--glass-card-bg)',
      border: '1px solid var(--glass-card-border)',
      boxShadow: 'var(--glass-card-shadow)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 14,
      cursor: 'pointer'
    }}
  >
    <div>
      <div style={{ fontSize: 13, fontWeight: 650 }}>{title}</div>
      <div style={{ fontSize: 11.5, color: 'var(--text-muted)', marginTop: 3 }}>{desc}</div>
    </div>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
      style={{ width: 18, height: 18, accentColor: '#0068FF', cursor: 'pointer', flexShrink: 0 }}
    />
  </label>
);

function formatSpace(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 GB';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1024) return `${(gb / 1024).toFixed(1)} TB`;
  return `${gb >= 100 ? gb.toFixed(0) : gb.toFixed(1)} GB`;
}
