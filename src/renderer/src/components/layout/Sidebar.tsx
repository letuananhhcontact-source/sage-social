import React, { useState } from 'react';
import { HardDrive, PanelLeft, Plus, Server, Settings } from 'lucide-react';
import { PLATFORM_ORDER, PLATFORMS, platformsInUse } from '@shared/platforms';
import type {
  AccountRuntimeStatus,
  PlatformId,
  SocialAccount,
  VaultStatusSummary
} from '@shared/types';
import { parseCssColor, relativeLuminance } from '@shared/surfaces';
import { describeStorage, initialsOf } from '../../lib/format';
import { PlatformIcon } from '../icons/PlatformIcons';
import { GlassLayers } from '../liquid/Glass';
import { LiquidSlidingGroup, type LiquidStretchIntensity } from '../liquid/LiquidSlidingGroup';

interface SidebarProps {
  accounts: SocialAccount[];
  statuses: Record<string, AccountRuntimeStatus>;
  activeAccountId: string | null;
  vaultStatus: VaultStatusSummary;
  collapsed: boolean;
  stretch: LiquidStretchIntensity;
  trafficLights: React.ReactNode;
  onSelectAccount: (accountId: string) => void;
  onAddAccount: (platform?: PlatformId) => void;
  onToggleCollapsed: () => void;
  onOpenStorage: () => void;
  onOpenSettings: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  accounts,
  statuses,
  activeAccountId,
  vaultStatus,
  collapsed,
  stretch,
  trafficLights,
  onSelectAccount,
  onAddAccount,
  onToggleCollapsed,
  onOpenStorage,
  onOpenSettings
}) => {
  const storage = describeStorage(vaultStatus);
  const used = platformsInUse(accounts);
  const unused = PLATFORM_ORDER.filter((id) => !used.includes(id));
  const collapseLabel = collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên';

  return (
    <aside className="sidebar glass glass-panel" data-collapsed={collapsed || undefined}>
      <GlassLayers maxRim={18} frost={30} />
      <div className="sidebar-head drag">
        {trafficLights}
        <button
          type="button"
          className="icon-btn no-drag"
          title={collapseLabel}
          aria-label={collapseLabel}
          onClick={onToggleCollapsed}
        >
          <PanelLeft size={16} />
        </button>
      </div>

      <nav className="sidebar-list scroll" aria-label="Tài khoản">
        <LiquidSlidingGroup
          activeId={activeAccountId}
          axis="vertical"
          radius={10}
          stretchIntensity={stretch}
          className="source-list"
        >
          {used.map((id) => (
            <React.Fragment key={id}>
              <div className="source-heading">{PLATFORMS[id].name}</div>
              {accounts
                .filter((account) => account.platform === id)
                .map((account) => (
                  <AccountItem
                    key={account.id}
                    account={account}
                    status={statuses[account.id]}
                    active={account.id === activeAccountId}
                    onSelect={() => onSelectAccount(account.id)}
                  />
                ))}
            </React.Fragment>
          ))}

        </LiquidSlidingGroup>

        {unused.length > 0 && (
          <div className="platform-shelf">
            <div className="source-heading">Thêm nền tảng</div>
            <div className="platform-shelf-grid">
              {unused.map((id) => (
                <button
                  key={id}
                  type="button"
                  className="platform-shelf-item"
                  title={`Thêm ${PLATFORMS[id].name}`}
                  aria-label={`Thêm ${PLATFORMS[id].name}`}
                  onClick={() => onAddAccount(id)}
                >
                  <PlatformIcon platform={id} size={26} active />
                </button>
              ))}
            </div>
          </div>
        )}
      </nav>

      <div className="sidebar-foot">
        <button
          type="button"
          data-testid="vault-button"
          className="storage-chip"
          title={`${storage.title}: ${storage.detail}`}
          onClick={onOpenStorage}
        >
          <span className={`storage-icon tone-${storage.tone}`}>
            {vaultStatus.enabled ? <Server size={16} /> : <HardDrive size={16} />}
          </span>
          <span className="storage-text">
            <strong>{storage.title}</strong>
            <span>{storage.detail}</span>
          </span>
        </button>
        <div className="sidebar-actions">
          <button
            type="button"
            className="icon-btn"
            title="Thêm tài khoản (Ctrl+N)"
            aria-label="Thêm tài khoản"
            onClick={() => onAddAccount()}
          >
            <Plus size={17} />
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Cài đặt (Ctrl+,)"
            aria-label="Cài đặt"
            onClick={onOpenSettings}
          >
            <Settings size={16} />
          </button>
        </div>
      </div>
    </aside>
  );
};

interface AccountItemProps {
  account: SocialAccount;
  status?: AccountRuntimeStatus;
  active: boolean;
  onSelect: () => void;
}

const AccountItem: React.FC<AccountItemProps> = ({ account, status, active, onSelect }) => {
  const unread = status?.unreadCount ?? 0;
  const problem = status?.nativeError || status?.mountError || status?.lastSyncError;
  const title = problem ? `${account.name}: ${problem}` : account.name;
  return (
    <button
      type="button"
      data-liquid-id={account.id}
      className="source-item"
      aria-current={active ? 'page' : undefined}
      title={title}
      onClick={onSelect}
    >
      <AccountAvatar account={account} />
      <span className="source-name">{account.name}</span>
      {problem && unread === 0 && <span className="dot tone-warn" aria-label="Có vấn đề" />}
      {unread > 0 && (
        <span className="unread" aria-label={`${unread} tin chưa đọc`}>
          {unread > 99 ? '99+' : unread}
        </span>
      )}
    </button>
  );
};

/** The signed-in user's own picture once the app has it, initials until then. */
const AccountAvatar: React.FC<{ account: SocialAccount }> = ({ account }) => {
  const [broken, setBroken] = useState<string>();
  const picture = account.avatar && account.avatar !== broken ? account.avatar : undefined;
  const isSite = account.platform === 'web';
  return (
    <span
      className="avatar"
      data-picture={picture ? (isSite ? 'site' : 'person') : undefined}
      style={
        picture
          ? undefined
          : { background: account.accentColor, color: readableOn(account.accentColor) }
      }
    >
      {picture ? (
        <img src={picture} alt="" draggable={false} onError={() => setBroken(picture)} />
      ) : (
        initialsOf(account.name)
      )}
      {!(isSite && picture) && (
        <span className="avatar-badge">
          <PlatformIcon platform={account.platform} size={15} active />
        </span>
      )}
    </span>
  );
};

/** White initials vanish on the lighter swatches (yellow, cyan), so those get dark ones. */
function readableOn(color: string): string {
  const rgb = parseCssColor(color);
  return rgb && relativeLuminance(rgb) > 0.3 ? 'rgba(0, 0, 0, 0.82)' : '#ffffff';
}
