import React, { useMemo, useState } from 'react';
import { Globe, ShieldCheck, Trash2 } from 'lucide-react';
import { ACCOUNT_ACCENT_SWATCHES, PLATFORM_ORDER, PLATFORMS } from '@shared/platforms';
import type {
  CreateAccountInput,
  PlatformId,
  SocialAccount,
  UpdateAccountInput,
  ZaloInstallInfo
} from '@shared/types';
import { PlatformIcon } from '../icons/PlatformIcons';
import {
  LiquidSlidingGroup,
  type LiquidStretchIntensity
} from '../liquid/LiquidSlidingGroup';
import { GlassModalFrame } from './GlassModalFrame';

interface AccountModalProps {
  mode: 'create' | 'edit';
  initialPlatform: PlatformId;
  editingAccount?: SocialAccount | null;
  zaloInstall: ZaloInstallInfo;
  backdropDataUrl: string | null;
  stretchIntensity: LiquidStretchIntensity;
  onClose: () => void;
  onCreate: (input: CreateAccountInput) => Promise<void>;
  onUpdate: (input: UpdateAccountInput) => Promise<void>;
  onDelete?: (accountId: string, deleteNetworkData: boolean) => Promise<void>;
}

export const AccountModal: React.FC<AccountModalProps> = ({
  mode,
  initialPlatform,
  editingAccount,
  zaloInstall,
  backdropDataUrl,
  stretchIntensity,
  onClose,
  onCreate,
  onUpdate,
  onDelete
}) => {
  const [platform, setPlatform] = useState<PlatformId>(
    editingAccount?.platform || initialPlatform
  );
  const platformDef = PLATFORMS[platform];

  const [name, setName] = useState(editingAccount?.name || '');
  const [variantId, setVariantId] = useState(
    editingAccount?.variantId || platformDef.variants[0].id
  );
  const [accentColor, setAccentColor] = useState(
    editingAccount?.accentColor || platformDef.accentHex
  );
  const [keepAlive, setKeepAlive] = useState(
    editingAccount?.keepAlive ?? platformDef.keepAliveDefault
  );
  const [proxyEnabled, setProxyEnabled] = useState(editingAccount?.proxy.enabled || false);
  const [proxyRules, setProxyRules] = useState(editingAccount?.proxy.rules || '');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteNetworkCopy, setDeleteNetworkCopy] = useState(false);

  const selectedVariant = useMemo(
    () => platformDef.variants.find((v) => v.id === variantId) || platformDef.variants[0],
    [platformDef, variantId]
  );

  const handlePlatformChange = (nextPlatform: PlatformId): void => {
    setPlatform(nextPlatform);
    const nextDef = PLATFORMS[nextPlatform];
    setVariantId(nextDef.variants[0].id);
    setAccentColor(nextDef.accentHex);
    setKeepAlive(nextDef.keepAliveDefault);
  };

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setSubmitting(true);
    setSubmitError(null);
    try {
      if (mode === 'create') {
        await onCreate({
          platform,
          name: name.trim() || `${platformDef.name} Mới`,
          variantId: selectedVariant.id,
          accentColor,
          keepAlive,
          proxy: {
            enabled: proxyEnabled,
            rules: proxyRules.trim()
          }
        });
      } else if (editingAccount) {
        await onUpdate({
          id: editingAccount.id,
          name: name.trim() || editingAccount.name,
          variantId: selectedVariant.id,
          accentColor,
          keepAlive,
          proxy: {
            enabled: proxyEnabled,
            rules: proxyRules.trim()
          }
        });
      }
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Không thể lưu tài khoản. Vui lòng thử lại.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <GlassModalFrame
      title={mode === 'create' ? 'Thêm tài khoản mạng xã hội' : `Cấu hình: ${editingAccount?.name}`}
      subtitle={
        mode === 'create'
          ? 'Tạo hồ sơ Chromium cách ly độc lập — đăng nhập song song không cần Sandboxie.'
          : 'Tùy chỉnh tên hiển thị, chế độ chạy nền giữ phiên và proxy riêng cho tài khoản này.'
      }
      maxWidth={590}
      backdropDataUrl={backdropDataUrl}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Platform Selector (Sliding Liquid Glass Pills) */}
        {mode === 'create' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Chọn nền tảng
            </label>
            <LiquidSlidingGroup
              activeId={platform}
              axis="horizontal"
              radius={14}
              stretchIntensity={stretchIntensity}
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(5, minmax(0, 1fr))',
                gap: 6,
                padding: 5,
                borderRadius: 18,
                background: 'var(--glass-subtrack-bg)',
                boxShadow: 'var(--glass-subtrack-shadow)',
                border: '1px solid var(--divider)'
              }}
            >
              {PLATFORM_ORDER.map((pid) => {
                const def = PLATFORMS[pid];
                const active = pid === platform;
                return (
                  <button
                    key={pid}
                    type="button"
                    data-liquid-id={pid}
                    onClick={() => handlePlatformChange(pid)}
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      padding: '10px 6px',
                      borderRadius: 14,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 6
                    }}
                  >
                    <PlatformIcon platform={pid} size={24} active={active} />
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: active ? 700 : 500,
                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                      }}
                    >
                      {def.name}
                    </span>
                  </button>
                );
              })}
            </LiquidSlidingGroup>
          </div>
        )}

        {/* Variant Selector (Sliding Liquid Glass) */}
        {platformDef.variants.length > 1 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
              Chế độ ứng dụng
            </label>
            <LiquidSlidingGroup
              activeId={selectedVariant.id}
              axis="horizontal"
              radius={12}
              stretchIntensity={stretchIntensity}
              style={{
                display: 'flex',
                gap: 6,
                padding: 4,
                borderRadius: 15,
                background: 'var(--glass-subtrack-bg)',
                boxShadow: 'var(--glass-subtrack-shadow)',
                border: '1px solid var(--divider)'
              }}
            >
              {platformDef.variants.map((v) => {
                const active = v.id === selectedVariant.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    data-liquid-id={v.id}
                    onClick={() => setVariantId(v.id)}
                    style={{
                      position: 'relative',
                      zIndex: 2,
                      flex: 1,
                      border: 'none',
                      background: 'transparent',
                      cursor: 'pointer',
                      padding: '8px 10px',
                      borderRadius: 12,
                      fontSize: 12.5,
                      fontWeight: active ? 650 : 500,
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                    }}
                  >
                    {v.label}
                  </button>
                );
              })}
            </LiquidSlidingGroup>
            <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
              {selectedVariant.description}
            </span>
            {platform === 'zalo' && selectedVariant.id === 'zalo-native' && (
              <div
                style={{
                  fontSize: 11.5,
                  padding: '8px 11px',
                  borderRadius: 11,
                  background: zaloInstall.found
                    ? 'rgba(34, 197, 94, 0.12)'
                    : 'rgba(245, 158, 11, 0.14)',
                  border: `1px solid ${
                    zaloInstall.found ? 'rgba(34, 197, 94, 0.35)' : 'rgba(245, 158, 11, 0.38)'
                  }`,
                  color: zaloInstall.found ? 'var(--text-primary)' : 'var(--status-warn)'
                }}
              >
                {zaloInstall.found
                  ? `✓ Đã phát hiện ${zaloInstall.versionLabel} (${zaloInstall.executablePath}) — chạy đa tài khoản độc lập không cần Sandboxie.`
                  : '⚠ Chưa phát hiện Zalo PC trên máy. Bạn có thể chọn đường dẫn Zalo.exe trong Cài đặt hoặc chuyển sang Zalo Web.'}
              </div>
            )}
          </div>
        )}

        {/* Account Name */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <label
            htmlFor="account-name-input"
            style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}
          >
            Tên gợi nhớ cho tài khoản
          </label>
          <input
            id="account-name-input"
            type="text"
            className="glass-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`Ví dụ: ${platformDef.name} Công Việc, ${platformDef.name} Cá Nhân, Sale 01...`}
            autoFocus
          />
        </div>

        {/* Accent Color Swatches */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-secondary)' }}>
            Màu nhận diện avatar
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {ACCOUNT_ACCENT_SWATCHES.map((hex) => {
              const selected = accentColor.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setAccentColor(hex)}
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: 99,
                    background: hex,
                    border: selected ? '2.5px solid #fff' : '1.5px solid var(--swatch-border)',
                    boxShadow: selected ? `0 0 0 2.5px ${hex}, 0 3px 8px ${hex}55` : 'none',
                    cursor: 'pointer',
                    transform: selected ? 'scale(1.12)' : 'scale(1)',
                    transition: 'transform 0.18s ease, box-shadow 0.18s ease'
                  }}
                />
              );
            })}
          </div>
        </div>

        {/* Zalo Anti-Logout / Keep Alive Card */}
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 16,
            background:
              platform === 'zalo'
                ? 'var(--pill-accent-bg)'
                : 'var(--glass-card-bg)',
            border:
              platform === 'zalo'
                ? '1px solid var(--pill-accent-border)'
                : '1px solid var(--glass-card-border)',
            boxShadow: platform === 'zalo' ? undefined : 'var(--glass-card-shadow)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
            <ShieldCheck
              size={18}
              style={{
                color: platform === 'zalo' ? 'var(--status-sync)' : 'var(--status-ok)',
                marginTop: 2,
                flexShrink: 0
              }}
            />
            <div>
              <div style={{ fontSize: 13, fontWeight: 650, color: 'var(--text-primary)' }}>
                {platform === 'zalo'
                  ? 'Bảo vệ phiên Zalo chống đăng xuất & giữ lịch sử chat bền vững'
                  : 'Giữ kết nối nền liên tục (Không ngủ đông)'}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 3 }}>
                {platform === 'zalo'
                  ? 'Khóa vân tay Chrome cố định, giữ WebSocket chạy nền, bảo toàn IndexedDB cục bộ và tự động sao lưu lên ổ Network nếu bật.'
                  : 'Nhận thông báo tin nhắn tức thời ngay cả khi đang mở nền tảng khác.'}
              </div>
            </div>
          </div>
          <input
            type="checkbox"
            checked={keepAlive}
            onChange={(e) => setKeepAlive(e.target.checked)}
            style={{ width: 18, height: 18, accentColor: '#0068FF', cursor: 'pointer' }}
          />
        </div>

        {/* Optional Per-Account Proxy */}
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 16,
            background: 'var(--glass-card-bg)',
            border: '1px solid var(--glass-card-border)',
            boxShadow: 'var(--glass-card-shadow)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} style={{ color: 'var(--text-secondary)' }} />
              <span style={{ fontSize: 13, fontWeight: 600 }}>Proxy riêng cho tài khoản (Tùy chọn)</span>
            </div>
            <input
              type="checkbox"
              checked={proxyEnabled}
              onChange={(e) => setProxyEnabled(e.target.checked)}
              style={{ width: 17, height: 17, accentColor: '#0068FF', cursor: 'pointer' }}
            />
          </div>
          {proxyEnabled && (
            <input
              type="text"
              className="glass-input"
              value={proxyRules}
              onChange={(e) => setProxyRules(e.target.value)}
              placeholder="Ví dụ: http://127.0.0.1:8080 hoặc socks5://127.0.0.1:1080"
              style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5 }}
            />
          )}
        </div>

        {/* Edit Mode: Safe Delete & Native Zalo DB Repair */}
        {mode === 'edit' && editingAccount && editingAccount.platform === 'zalo' && editingAccount.variantId === 'zalo-native' && (
          <div
            style={{
              padding: '11px 14px',
              borderRadius: 16,
              background: 'rgba(245, 158, 11, 0.08)',
              border: '1px solid rgba(245, 158, 11, 0.28)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10
            }}
          >
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
              Zalo PC bị treo <strong style={{ color: 'var(--text-primary)' }}>Đang gửi</strong> hoặc lỗi đồng bộ? Làm mới database cục bộ để đăng nhập lại sạch sẽ:
            </div>
            <button
              type="button"
              className="glass-btn"
              style={{ padding: '6px 12px', fontSize: 12, flexShrink: 0 }}
              onClick={async () => {
                setSubmitError(null);
                try {
                  await window.sageApi.resetNativeZaloProfile(editingAccount.id);
                  onClose();
                } catch (err) {
                  setSubmitError(
                    err instanceof Error ? err.message : 'Không thể làm mới database Zalo PC.'
                  );
                }
              }}
            >
              Làm mới DB
            </button>
          </div>
        )}

        {/* Edit Mode: Safe Delete Section */}
        {mode === 'edit' && editingAccount && onDelete && (
          <div
            style={{
              padding: '12px 14px',
              borderRadius: 16,
              background: 'rgba(239, 68, 68, 0.08)',
              border: '1px solid rgba(239, 68, 68, 0.25)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10
            }}
          >
            {!confirmDelete ? (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Xóa tài khoản khỏi danh sách quản lý
                </span>
                <button
                  type="button"
                  className="glass-btn glass-btn-danger"
                  style={{ padding: '6px 12px', fontSize: 12 }}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={14} />
                  <span>Xóa tài khoản</span>
                </button>
              </div>
            ) : (
              <>
                <div style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--danger-text)' }}>
                  Xác nhận xóa "{editingAccount.name}"?
                </div>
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
                    checked={deleteNetworkCopy}
                    onChange={(e) => setDeleteNetworkCopy(e.target.checked)}
                  />
                  <span>Xóa luôn bản sao lưu lịch sử chat trên ổ đĩa Network (mặc định giữ lại để an toàn)</span>
                </label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="glass-btn glass-btn-danger"
                    style={{ padding: '7px 14px', fontSize: 12 }}
                    onClick={async () => {
                      setSubmitError(null);
                      try {
                        await onDelete(editingAccount.id, deleteNetworkCopy);
                        onClose();
                      } catch (err) {
                        setSubmitError(
                          err instanceof Error ? err.message : 'Không thể xóa tài khoản.'
                        );
                      }
                    }}
                  >
                    Xác nhận xóa
                  </button>
                  <button
                    type="button"
                    className="glass-btn"
                    style={{ padding: '7px 14px', fontSize: 12 }}
                    onClick={() => setConfirmDelete(false)}
                  >
                    Hủy
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {submitError && (
          <div
            role="alert"
            style={{
              padding: '10px 13px',
              borderRadius: 12,
              background: 'rgba(239, 68, 68, 0.14)',
              border: '1px solid rgba(239, 68, 68, 0.4)',
              color: 'var(--status-err)',
              fontSize: 12.5,
              fontWeight: 550
            }}
          >
            {submitError}
          </div>
        )}

        {/* Footer Actions */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'flex-end',
            gap: 10,
            paddingTop: 6
          }}
        >
          <button type="button" className="glass-btn" onClick={onClose}>
            Hủy
          </button>
          <button type="submit" className="glass-btn glass-btn-primary" disabled={submitting}>
            {submitting
              ? 'Đang khởi tạo...'
              : mode === 'create'
                ? 'Tạo & Mở ngay'
                : 'Lưu thay đổi'}
          </button>
        </div>
      </form>
    </GlassModalFrame>
  );
};
