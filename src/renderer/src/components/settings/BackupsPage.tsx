import React, { useState } from 'react';
import { ChevronDown, UploadCloud } from 'lucide-react';
import type {
  AccountRuntimeStatus,
  AppSettings,
  SocialAccount,
  VaultSnapshotInfo,
  VaultStatusSummary
} from '@shared/types';
import { errorText, formatBytes, formatTime } from '../../lib/format';
import { PlatformIcon } from '../icons/PlatformIcons';
import { Group, Notice, Row } from '../ui/Controls';
import { NumberField } from './StoragePage';

export interface BackupsPageProps {
  accounts: SocialAccount[];
  statuses: Record<string, AccountRuntimeStatus>;
  settings: AppSettings;
  vaultStatus: VaultStatusSummary;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onSyncAll: () => Promise<void>;
  onSyncAccount: (accountId: string) => Promise<void>;
  onRestoreSnapshot: (accountId: string, snapshotId: string) => Promise<boolean>;
}

export const BackupsPage: React.FC<BackupsPageProps> = ({
  accounts,
  statuses,
  settings,
  vaultStatus,
  onUpdateSettings,
  onSyncAll,
  onSyncAccount,
  onRestoreSnapshot
}) => {
  const [openId, setOpenId] = useState<string | null>(null);
  const [snapshots, setSnapshots] = useState<VaultSnapshotInfo[] | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState('');

  if (!settings.networkVaultEnabled) {
    return (
      <p className="page-empty">
        Đồng bộ và bản lưu cần ổ Network. App đang lưu trên máy này nên hai phần này tạm nghỉ.
      </p>
    );
  }

  const toggle = async (accountId: string): Promise<void> => {
    setConfirmId(null);
    setError('');
    if (openId === accountId) {
      setOpenId(null);
      return;
    }
    setOpenId(accountId);
    setSnapshots(null);
    try {
      setSnapshots(await window.sageApi.listAccountSnapshots(accountId));
    } catch (err) {
      setSnapshots([]);
      setError(errorText(err, 'Chưa đọc được danh sách bản lưu.'));
    }
  };

  const syncing = vaultStatus.state === 'syncing';
  const canSync = vaultStatus.reachable && !syncing;

  return (
    <>
      <div className="page-actions">
        <p>{vaultStatus.message}</p>
        <button type="button" className="btn btn-primary" disabled={!canSync} onClick={onSyncAll}>
          <UploadCloud size={15} /> {syncing ? 'Đang đồng bộ' : 'Đồng bộ tất cả'}
        </button>
      </div>

      {error && <Notice tone="error">{error}</Notice>}

      <Group title="Tài khoản">
        {accounts.map((account) => {
          const status = statuses[account.id];
          const last = formatTime(status?.lastSyncedAt || account.lastSyncedAt);
          const open = openId === account.id;
          return (
            <React.Fragment key={account.id}>
              <Row
                icon={<PlatformIcon platform={account.platform} size={22} active />}
                title={account.name}
                detail={
                  <>
                    {status?.hasConflict ? (
                      <span className="tone-text-warn">
                        Đang mở trên máy {status.conflictOwner || 'khác'}. Đóng ở máy đó rồi đồng bộ lại.
                      </span>
                    ) : status?.lastSyncError ? (
                      <span className="tone-text-warn">{status.lastSyncError}</span>
                    ) : last ? (
                      `Đồng bộ lúc ${last}`
                    ) : (
                      'Chưa đồng bộ'
                    )}
                    {status?.chatDbBytes ? `, dữ liệu chat ${formatBytes(status.chatDbBytes)}` : ''}
                  </>
                }
              >
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={!canSync || status?.syncState === 'syncing'}
                  onClick={() => onSyncAccount(account.id)}
                >
                  Đồng bộ
                </button>
                <button
                  type="button"
                  className="btn btn-small"
                  aria-expanded={open}
                  onClick={() => toggle(account.id)}
                >
                  Bản lưu <ChevronDown size={13} className={open ? 'flip' : undefined} />
                </button>
              </Row>
              {open && (
                <div className="snapshots">
                  {snapshots === null && <p className="help">Đang đọc bản lưu</p>}
                  {snapshots?.length === 0 && !error && (
                    <p className="help">Chưa có bản lưu nào. Bản đầu tiên có sau lần đồng bộ kế tiếp.</p>
                  )}
                  {snapshots?.map((snapshot) => (
                    <div className="snapshot" key={snapshot.id}>
                      <span>
                        <strong>{formatTime(snapshot.createdAt)}</strong>
                        {` từ máy ${snapshot.machineName}, ${formatBytes(snapshot.sizeBytes)}`}
                      </span>
                      {confirmId === snapshot.id ? (
                        <span className="btn-row">
                          <button
                            type="button"
                            className="btn btn-small btn-primary"
                            onClick={async () => {
                              setConfirmId(null);
                              await onRestoreSnapshot(account.id, snapshot.id);
                            }}
                          >
                            Quay về bản này
                          </button>
                          <button
                            type="button"
                            className="btn btn-small"
                            onClick={() => setConfirmId(null)}
                          >
                            Hủy
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => setConfirmId(snapshot.id)}
                        >
                          Khôi phục…
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </Group>

      <Group>
        <Row title="Số bản lưu giữ lại" detail="Cho mỗi tài khoản. Bản cũ nhất bị xóa trước.">
          <NumberField
            label="Số bản lưu giữ lại cho mỗi tài khoản"
            value={settings.maxSnapshotsPerAccount}
            min={1}
            max={20}
            onCommit={(value) => onUpdateSettings({ maxSnapshotsPerAccount: value })}
          />
        </Row>
      </Group>
    </>
  );
};
