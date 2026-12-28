import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Moon,
  PictureInPicture2,
  RotateCw,
  Search,
  SlidersHorizontal,
  Sun,
  UploadCloud,
  Volume2,
  VolumeX
} from 'lucide-react';
import { accountKind, isSyncedAccount, PLATFORMS } from '@shared/platforms';
import type {
  AccountRuntimeStatus,
  PlatformId,
  ResolvedTheme,
  SocialAccount,
  VaultStatusSummary
} from '@shared/types';
import { formatTime } from '../../lib/format';
import { GlassLayers } from '../liquid/Glass';

interface ToolbarProps {
  platform: PlatformId;
  account: SocialAccount | null;
  status?: AccountRuntimeStatus;
  vaultStatus: VaultStatusSummary;
  theme: ResolvedTheme;
  findOpen: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onToggleMute: () => void;
  onToggleFind: () => void;
  onToggleDetach: () => void;
  onRestartApp: () => void;
  onCloseExternalZalo: () => void;
  onEditAccount: () => void;
  onSync: () => void;
  onToggleTheme: () => void;
}

const Tool: React.FC<{
  label: string;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ label, disabled, pressed, onClick, children }) => (
  <button
    type="button"
    className="tool"
    title={label}
    aria-label={label}
    aria-pressed={pressed}
    disabled={disabled}
    onClick={onClick}
  >
    {children}
  </button>
);

const Capsule: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="capsule glass no-drag">
    <GlassLayers maxRim={10} frost={14} />
    {children}
  </div>
);

export const Toolbar: React.FC<ToolbarProps> = ({
  platform,
  account,
  status,
  vaultStatus,
  theme,
  findOpen,
  onBack,
  onForward,
  onReload,
  onToggleMute,
  onToggleFind,
  onToggleDetach,
  onRestartApp,
  onCloseExternalZalo,
  onEditAccount,
  onSync,
  onToggleTheme
}) => {
  const native = account !== null && accountKind(account) !== 'web';
  const appName = PLATFORMS[platform].name;
  const syncing = vaultStatus.state === 'syncing';
  const variant = account
    ? PLATFORMS[platform].variants.find((v) => v.id === account.variantId)?.label
    : undefined;

  return (
    <header className="toolbar drag">
      {account && !native && (
        <Capsule>
          <Tool label="Quay lại" disabled={!status?.canGoBack} onClick={onBack}>
            <ChevronLeft size={18} />
          </Tool>
          <Tool label="Tiến tới" disabled={!status?.canGoForward} onClick={onForward}>
            <ChevronRight size={18} />
          </Tool>
        </Capsule>
      )}

      <div className="toolbar-title">
        <h1>{account?.name ?? PLATFORMS[platform].name}</h1>
        <p>{account ? subtitle(account, variant, status, vaultStatus) : 'Chưa có tài khoản'}</p>
      </div>

      {native && status?.zaloSyncConfirmStalled && (
        <button
          type="button"
          className="btn btn-warn no-drag"
          title="Điện thoại đã bấm Đồng bộ nhưng Zalo trên máy chưa nhận. Mở lại Zalo sẽ nối lại, không bị đăng xuất."
          onClick={onRestartApp}
        >
          Zalo treo đồng bộ, mở lại
        </button>
      )}
      {native && status?.externalDuplicateZalo && (
        <button
          type="button"
          className="btn btn-warn no-drag"
          title="Tài khoản này còn đang mở trong ứng dụng Zalo riêng, dễ làm tin nhắn kẹt ở Đang gửi."
          onClick={onCloseExternalZalo}
        >
          Đóng Zalo đang mở trùng
        </button>
      )}

      {account && (
        <Capsule>
          {native ? (
            <>
              <Tool label={`Mở lại ${appName}`} onClick={onRestartApp}>
                <RotateCw size={16} className={status?.loading ? 'spin' : undefined} />
              </Tool>
              <Tool
                label={
                  status?.nativeDetached
                    ? `Ghép ${appName} vào cửa sổ này`
                    : `Tách ${appName} ra cửa sổ riêng`
                }
                pressed={Boolean(status?.nativeDetached)}
                onClick={onToggleDetach}
              >
                <PictureInPicture2 size={16} />
              </Tool>
            </>
          ) : (
            <>
              <Tool label="Tải lại (Ctrl+R)" onClick={onReload}>
                <RotateCw size={16} className={status?.loading ? 'spin' : undefined} />
              </Tool>
              <Tool
                label={account.muted ? 'Bật âm thanh' : 'Tắt tiếng'}
                pressed={account.muted}
                onClick={onToggleMute}
              >
                {account.muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </Tool>
              <Tool label="Tìm trong trang (Ctrl+F)" pressed={findOpen} onClick={onToggleFind}>
                <Search size={16} />
              </Tool>
            </>
          )}
          <Tool label="Cấu hình tài khoản" onClick={onEditAccount}>
            <SlidersHorizontal size={16} />
          </Tool>
        </Capsule>
      )}

      <Capsule>
        {vaultStatus.enabled && (
          <Tool
            label={syncing ? 'Đang đồng bộ lên ổ Network' : 'Đồng bộ lên ổ Network ngay'}
            disabled={syncing}
            onClick={onSync}
          >
            <UploadCloud size={17} className={syncing ? 'pulse' : undefined} />
          </Tool>
        )}
        <Tool
          label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
          onClick={onToggleTheme}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </Tool>
      </Capsule>
    </header>
  );
};

function subtitle(
  account: SocialAccount,
  variant: string | undefined,
  status: AccountRuntimeStatus | undefined,
  vaultStatus: VaultStatusSummary
): string {
  const parts = [variant];
  if (status?.nativeDetached) parts.push('đang ở cửa sổ riêng');
  if (vaultStatus.enabled && !isSyncedAccount(account)) {
    parts.push('dữ liệu nằm trên máy này');
  } else if (vaultStatus.enabled && status) {
    const last = formatTime(status.lastSyncedAt);
    if (status.syncState === 'syncing') parts.push('đang đồng bộ');
    else if (status.syncState === 'conflict') {
      parts.push(`đang mở trên máy ${status.conflictOwner || 'khác'}`);
    } else if (status.syncState === 'error') parts.push('chưa đồng bộ được');
    else if (status.syncState === 'offline') parts.push('chờ ổ Network để đồng bộ');
    else if (last) parts.push(`đồng bộ lúc ${last}`);
  }
  return parts.filter(Boolean).join(', ');
}
