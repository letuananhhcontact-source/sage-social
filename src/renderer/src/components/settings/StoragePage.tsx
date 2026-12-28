import React, { useState } from 'react';
import { ArrowRightLeft, HardDrive, RefreshCw, Server } from 'lucide-react';
import type {
  AppSettings,
  ConfigureStorageInput,
  ConfigureStorageResult,
  LocalDriveOption,
  TransferDirection,
  VaultStatusSummary
} from '@shared/types';
import { describeStorage, errorText, formatBytes } from '../../lib/format';
import { Group, Notice, Row, Switch } from '../ui/Controls';

export interface StoragePageProps {
  settings: AppSettings;
  vaultStatus: VaultStatusSummary;
  localDrives: LocalDriveOption[];
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onConfigureStorage: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
  onSetVaultPath: (path: string) => Promise<void>;
  onReconnect: () => Promise<void>;
  onImportFromVault: () => Promise<void>;
  onTransfer: (direction: TransferDirection) => void;
}

export const StoragePage: React.FC<StoragePageProps> = ({
  settings,
  vaultStatus,
  localDrives,
  onUpdateSettings,
  onConfigureStorage,
  onSetVaultPath,
  onReconnect,
  onImportFromVault,
  onTransfer
}) => {
  const onNetwork = settings.networkVaultEnabled;
  const status = describeStorage(vaultStatus);
  const [checking, setChecking] = useState(false);
  const [importing, setImporting] = useState(false);

  const checkNow = async (): Promise<void> => {
    setChecking(true);
    try {
      await onReconnect();
    } finally {
      setChecking(false);
    }
  };

  return (
    <>
      <section className="group-wrap">
        <h3 className="group-title">Nơi lưu dữ liệu</h3>
        <div className="places">
          <Place
            icon={<Server size={24} />}
            name="Ổ Network"
            path={settings.networkVaultPath || 'Chưa chọn thư mục'}
            active={onNetwork}
          />
          <Place
            icon={<HardDrive size={24} />}
            name="Máy này"
            path={settings.dataStoragePath}
            active={!onNetwork}
          />
        </div>
        <button
          type="button"
          className="btn btn-primary btn-large"
          onClick={() => onTransfer(onNetwork ? 'to-local' : 'to-network')}
        >
          <ArrowRightLeft size={16} />
          {onNetwork ? 'Chuyển hết dữ liệu về máy này…' : 'Chuyển hết dữ liệu lên ổ Network…'}
        </button>
      </section>

      {onNetwork && (
        <Group title="Ổ Network">
          <Row
            icon={<span className={`dot tone-${status.tone}`} />}
            title={status.detail}
            detail={
              vaultStatus.link?.viaUnc
                ? 'Windows chưa gắn lại ký tự ổ đĩa, app đang nối thẳng tới máy chủ.'
                : vaultStatus.link?.state === 'offline'
                  ? vaultStatus.link.reason
                  : undefined
            }
          >
            <button type="button" className="btn btn-small" disabled={checking} onClick={checkNow}>
              <RefreshCw size={13} className={checking ? 'spin' : undefined} /> Kiểm tra
            </button>
          </Row>
          <Row title="Thư mục" detail={<code>{settings.networkVaultPath || 'Chưa chọn'}</code>}>
            {settings.networkVaultPath && (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => window.sageApi.openVaultFolder()}
              >
                Mở
              </button>
            )}
            <button
              type="button"
              className="btn btn-small"
              onClick={async () => {
                const picked = await window.sageApi.browseNetworkFolder();
                if (picked) await onSetVaultPath(picked);
              }}
            >
              Đổi…
            </button>
          </Row>
          <Row title="Tự đồng bộ sau mỗi" detail="Phút, khi app đang mở">
            <NumberField
              label="Số phút giữa hai lần đồng bộ"
              value={settings.autoSyncIntervalMinutes}
              min={1}
              max={60}
              onCommit={(value) => onUpdateSettings({ autoSyncIntervalMinutes: value })}
            />
          </Row>
          <Row
            title="Lưu tệp tải xuống lên ổ Network"
            detail="Tệp được tải về máy trước rồi tự chuyển lên. Mất mạng giữa chừng cũng không hỏng tệp."
          >
            <Switch
              label="Lưu tệp tải xuống lên ổ Network"
              checked={settings.saveDownloadsToNetwork}
              onChange={(value) => onUpdateSettings({ saveDownloadsToNetwork: value })}
            />
          </Row>
          <Row
            title="Chạy Zalo thẳng trên ổ Network"
            detail="Không nên bật. Mạng ngắt là Zalo dừng, và dữ liệu chat dễ lỗi."
          >
            <Switch
              label="Chạy Zalo thẳng trên ổ Network"
              checked={settings.directNetworkZalo}
              onChange={(value) => onUpdateSettings({ directNetworkZalo: value })}
            />
          </Row>
          <Row title="Lấy tài khoản có sẵn trên ổ Network" detail="Dùng khi mới cài app trên máy này">
            <button
              type="button"
              className="btn btn-small"
              disabled={importing || !vaultStatus.reachable}
              onClick={async () => {
                setImporting(true);
                await onImportFromVault().finally(() => setImporting(false));
              }}
            >
              {importing ? 'Đang lấy' : 'Lấy về'}
            </button>
          </Row>
        </Group>
      )}

      <LocalFolder
        currentPath={settings.dataStoragePath}
        drives={localDrives}
        onConfigureStorage={onConfigureStorage}
      />
    </>
  );
};

const Place: React.FC<{ icon: React.ReactNode; name: string; path: string; active: boolean }> = ({
  icon,
  name,
  path,
  active
}) => (
  <div className="place" data-active={active || undefined}>
    {icon}
    <strong>{name}</strong>
    <code title={path}>{path}</code>
    <span className="place-state">{active ? 'Đang dùng' : 'Không dùng'}</span>
  </div>
);

const LocalFolder: React.FC<{
  currentPath: string;
  drives: LocalDriveOption[];
  onConfigureStorage: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
}> = ({ currentPath, drives, onConfigureStorage }) => {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [restarting, setRestarting] = useState(false);

  const pick = async (): Promise<void> => {
    const picked = await window.sageApi.browseLocalFolder();
    if (picked) setDraft(picked);
  };

  const apply = async (): Promise<void> => {
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      const result = await onConfigureStorage({ dataStoragePath: draft, migrateExisting: true });
      if (!result.success) setError(result.error || 'Chưa đổi được thư mục.');
      else if (result.restarting) setRestarting(true);
      else setDraft(null);
    } catch (err) {
      setError(errorText(err, 'Chưa đổi được thư mục.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Group
      title="Thư mục trên máy này"
      footer="Tài khoản luôn chạy từ thư mục này. Khi dùng ổ Network, dữ liệu được đồng bộ lên đó."
    >
      <Row title="Đang dùng" detail={<code>{currentPath}</code>}>
        <button type="button" className="btn btn-small" onClick={() => window.sageApi.openDataFolder()}>
          Mở
        </button>
        <button type="button" className="btn btn-small" disabled={busy} onClick={pick}>
          Đổi…
        </button>
      </Row>
      {draft === null &&
        drives
          .filter((d) => d.writable && !currentPath.toUpperCase().startsWith(d.letter.toUpperCase()))
          .map((drive) => (
            <Row
              key={drive.letter}
              title={`Ổ ${drive.letter}:`}
              detail={`Còn trống ${formatBytes(drive.freeBytes)}`}
            >
              <button
                type="button"
                className="btn btn-small"
                onClick={() => setDraft(drive.suggestedPath)}
              >
                Chuyển sang ổ này…
              </button>
            </Row>
          ))}
      {draft !== null && (
        <div className="row row-stack">
          <div className="row-text">
            <div className="row-title">Chuyển sang</div>
            <div className="row-detail">
              <code>{draft}</code>
            </div>
          </div>
          <p className="help">
            App sẽ đóng các tài khoản, chép dữ liệu sang thư mục mới rồi tự mở lại. Thư mục cũ được giữ
            nguyên.
          </p>
          {error && <Notice tone="error">{error}</Notice>}
          {restarting ? (
            <Notice tone="ok">Đã chép xong. App đang mở lại.</Notice>
          ) : (
            <div className="btn-row">
              <button type="button" className="btn btn-primary" disabled={busy} onClick={apply}>
                {busy ? 'Đang chép dữ liệu' : 'Chuyển và mở lại app'}
              </button>
              <button type="button" className="btn" disabled={busy} onClick={() => setDraft(null)}>
                Hủy
              </button>
            </div>
          )}
        </div>
      )}
    </Group>
  );
};

export const NumberField: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
}> = ({ label, value, min, max, onCommit }) => {
  const [text, setText] = useState(String(value));
  const commit = (): void => {
    const next = Math.min(max, Math.max(min, Math.round(Number(text)) || value));
    setText(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number"
      className="field field-number"
      aria-label={label}
      min={min}
      max={max}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
};
