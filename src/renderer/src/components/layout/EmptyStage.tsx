import React from 'react';
import { motion } from 'motion/react';
import { HardDrive, Layers, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import { PLATFORMS } from '@shared/platforms';
import type { PlatformId, VaultStatusSummary } from '@shared/types';
import { PlatformIcon } from '../icons/PlatformIcons';

interface EmptyStageProps {
  platform: PlatformId;
  dataStoragePath: string;
  vaultStatus: VaultStatusSummary;
  onAddAccount: () => void;
  onOpenVault: () => void;
  onOpenStorageSettings: () => void;
}

export const EmptyStage: React.FC<EmptyStageProps> = ({
  platform,
  dataStoragePath,
  vaultStatus,
  onAddAccount,
  onOpenVault,
  onOpenStorageSettings
}) => {
  const def = PLATFORMS[platform];

  return (
    <div
      className="liquid-glass"
      style={{
        width: '100%',
        height: '100%',
        borderRadius: 'var(--viewport-radius)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 32,
        overflow: 'auto'
      }}
    >
      <motion.div
        key={platform}
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
        style={{
          maxWidth: 620,
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: 20
        }}
      >
        <div
          style={{
            width: 78,
            height: 78,
            borderRadius: 24,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: `linear-gradient(145deg, rgba(${def.accentRgb}, 0.25), rgba(${def.secondaryRgb}, 0.14))`,
            border: '1px solid var(--hero-tile-border)',
            boxShadow: `0 16px 38px rgba(${def.accentRgb}, 0.32), inset 0 1px 0 rgba(255,255,255,0.5)`
          }}
        >
          <PlatformIcon platform={platform} size={44} active />
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <h1
            style={{
              fontSize: 26,
              fontWeight: 700,
              letterSpacing: '-0.02em',
              color: 'var(--text-primary)'
            }}
          >
            Không gian {def.name} đa tài khoản
          </h1>
          <p
            style={{
              fontSize: 14,
              lineHeight: 1.65,
              color: 'var(--text-secondary)',
              maxWidth: 520,
              margin: '0 auto'
            }}
          >
            {platform === 'zalo'
              ? 'Chạy trực tiếp ứng dụng Zalo PC thật (Zalo.exe) cho từng tài khoản với thư mục dữ liệu cô lập hoàn toàn — không cần Sandboxie, lưu gọn trên ổ C:/D: bạn chọn và hỗ trợ đồng bộ ổ đĩa Network khi cần.'
              : `Mỗi tài khoản ${def.name} chạy trong một phân vùng Chromium độc lập hoàn toàn — không cần Sandboxie, không xung đột cookie, hoạt động đầy đủ gọi thoại/video, gửi file & thông báo.`}
          </p>
        </div>

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <button
            type="button"
            className="glass-btn glass-btn-primary"
            onClick={onAddAccount}
            style={{ padding: '12px 22px', fontSize: 14, borderRadius: 15 }}
          >
            <Plus size={18} />
            <span>Thêm tài khoản {def.name}</span>
          </button>

          <button
            type="button"
            className="glass-btn"
            onClick={onOpenVault}
            style={{ padding: '12px 18px', fontSize: 13.5, borderRadius: 15 }}
          >
            <HardDrive size={16} />
            <span>{vaultStatus.enabled ? 'Ổ đĩa Network Vault' : 'Quản lý lưu trữ'}</span>
          </button>
        </div>

        {/* Active Storage Summary Pill */}
        {dataStoragePath && (
          <div
            className="liquid-glass"
            style={{
              width: '100%',
              marginTop: 2,
              padding: '12px 16px',
              borderRadius: 16,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 14,
              textAlign: 'left'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 11, minWidth: 0 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 11,
                  background: 'var(--pill-accent-bg)',
                  color: 'var(--platform-accent-fg)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <HardDrive size={17} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 650, color: 'var(--text-primary)' }}>
                  Đang lưu dữ liệu cục bộ
                  {vaultStatus.enabled && vaultStatus.reachable ? ' • Đã bật Network Vault' : ''}
                </div>
                <div
                  style={{
                    fontSize: 11.8,
                    color: 'var(--text-muted)',
                    fontFamily: 'var(--font-mono)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {dataStoragePath}
                </div>
              </div>
            </div>
            <button
              type="button"
              className="glass-btn"
              style={{ flexShrink: 0, padding: '7px 12px', fontSize: 12 }}
              onClick={onOpenStorageSettings}
            >
              Đổi ổ lưu
            </button>
          </div>
        )}

        {/* 3 Feature Pillars */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
            gap: 10,
            width: '100%',
            marginTop: 4
          }}
        >
          <FeaturePill
            icon={<Layers size={16} />}
            title="Cách ly phiên 100%"
            desc="Đăng nhập không giới hạn tài khoản cùng lúc không cần Sandboxie"
          />
          <FeaturePill
            icon={<ShieldCheck size={16} />}
            title="Chống đăng xuất Zalo"
            desc="Khóa vân tay trình duyệt cố định, chạy nền không ngủ đông, lưu IndexedDB"
          />
          <FeaturePill
            icon={<Sparkles size={16} />}
            title="Linh hoạt C / D / Network"
            desc="Lưu ngay trên ổ C hoặc D theo ý muốn, bật đồng bộ ổ mạng bất cứ lúc nào"
          />
        </div>
      </motion.div>
    </div>
  );
};

const FeaturePill: React.FC<{
  icon: React.ReactNode;
  title: string;
  desc: string;
}> = ({ icon, title, desc }) => (
  <div
    style={{
      padding: '13px 14px',
      borderRadius: 16,
      background: 'var(--glass-card-bg)',
      border: '1px solid var(--glass-card-border)',
      boxShadow: 'var(--glass-card-shadow)',
      textAlign: 'left',
      display: 'flex',
      flexDirection: 'column',
      gap: 6
    }}
  >
    <div style={{ color: 'var(--platform-accent-fg)' }}>{icon}</div>
    <div style={{ fontSize: 12.5, fontWeight: 650, color: 'var(--text-primary)' }}>{title}</div>
    <div style={{ fontSize: 11.5, lineHeight: 1.5, color: 'var(--text-muted)' }}>{desc}</div>
  </div>
);
