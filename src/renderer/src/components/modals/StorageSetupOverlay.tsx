import React, { useEffect, useState } from 'react';
import { FolderOpen, HardDrive, UsersRound } from 'lucide-react';
import type {
  ConfigureStorageInput,
  ConfigureStorageResult,
  StorageSetupState
} from '@shared/types';
import { errorText, formatBytes } from '../../lib/format';
import { SageBrandIcon } from '../icons/PlatformIcons';
import { Notice, Switch } from '../ui/Controls';
import { FullScreenPanel } from '../ui/FullScreenPanel';

interface StorageSetupOverlayProps {
  setup: StorageSetupState;
  trafficLights: React.ReactNode;
  onComplete: (input: ConfigureStorageInput) => Promise<ConfigureStorageResult>;
}

export const StorageSetupOverlay: React.FC<StorageSetupOverlayProps> = ({
  setup,
  trafficLights,
  onComplete
}) => {
  const { legacyData, localDrives } = setup;
  const [choice, setChoice] = useState('');
  const [customPath, setCustomPath] = useState('');
  const [useNetwork, setUseNetwork] = useState(false);
  const [networkPath, setNetworkPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState('');

  // Data that already exists is the safest default; otherwise the recommended drive.
  useEffect(() => {
    if (legacyData) setChoice(legacyData.dataPath);
    else {
      const best = localDrives.find((d) => d.recommended && d.writable) || localDrives.find((d) => d.writable);
      setChoice((current) => current || best?.suggestedPath || '');
    }
  }, [legacyData, localDrives]);

  const usesLegacy = Boolean(legacyData && choice === legacyData.dataPath);

  const submit = async (): Promise<void> => {
    if (!usesLegacy && useNetwork && !networkPath) {
      setError('Hãy chọn thư mục trên ổ Network, hoặc tắt mục đó.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const network = usesLegacy ? legacyData!.networkVaultPath : useNetwork ? networkPath : '';
      const result = await onComplete({
        dataStoragePath: choice,
        migrateExisting: false,
        networkVaultEnabled: Boolean(network),
        networkVaultPath: network
      });
      if (!result.success) setError(result.error || 'Chưa dùng được thư mục này.');
      setRestarting(Boolean(result.restarting));
    } catch (err) {
      setError(errorText(err, 'Chưa dùng được thư mục này.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <FullScreenPanel trafficLights={trafficLights}>
      <div className="setup">
        <SageBrandIcon size={52} />
        <h1>Dữ liệu của bạn nằm ở đâu?</h1>
        <p>Đây là nơi giữ phiên đăng nhập và lịch sử chat trên máy. Đổi lại được trong Cài đặt.</p>

        {setup.reason && <Notice tone="warn">{setup.reason}</Notice>}

        <div className="group setup-choices" role="radiogroup" aria-label="Nơi lưu dữ liệu">
          {legacyData && (
            <Choice
              icon={<UsersRound size={20} />}
              title={`Dùng tiếp ${legacyData.accountCount} tài khoản từ Prism Social`}
              detail={
                legacyData.networkVaultPath
                  ? `${legacyData.dataPath}, ổ Network ${legacyData.networkVaultPath}`
                  : legacyData.dataPath
              }
              checked={usesLegacy}
              onSelect={() => setChoice(legacyData.dataPath)}
            />
          )}
          {localDrives.map((drive) => (
            <Choice
              key={drive.letter}
              icon={<HardDrive size={20} />}
              title={`Ổ ${drive.letter}:${drive.label ? ` ${drive.label}` : ''}`}
              detail={
                drive.writable
                  ? `Còn trống ${formatBytes(drive.freeBytes)}, lưu tại ${drive.suggestedPath}`
                  : 'Không có quyền ghi'
              }
              disabled={!drive.writable}
              checked={choice === drive.suggestedPath}
              onSelect={() => setChoice(drive.suggestedPath)}
            />
          ))}
          <Choice
            icon={<FolderOpen size={20} />}
            title="Thư mục khác…"
            detail={customPath || undefined}
            checked={Boolean(customPath) && choice === customPath}
            onSelect={async () => {
              const picked = await window.sageApi.browseLocalFolder();
              if (picked) {
                setCustomPath(picked);
                setChoice(picked);
              }
            }}
          />
        </div>

        {usesLegacy && legacyData?.inUse && (
          <Notice tone="warn">
            Prism Social đang mở. Hãy thoát hẳn: bấm chuột phải vào biểu tượng ở khay hệ thống, chọn
            Thoát hoàn toàn.
          </Notice>
        )}

        {!usesLegacy && (
          <div className="group">
            <div className="row">
              <div className="row-text">
                <div className="row-title">Lưu cả lên ổ Network</div>
                <div className="row-detail">
                  {networkPath ? <code>{networkPath}</code> : 'Bật nếu dùng chung dữ liệu giữa nhiều máy.'}
                </div>
              </div>
              <div className="row-control">
                {useNetwork && (
                  <button
                    type="button"
                    className="btn btn-small"
                    onClick={async () => {
                      const picked = await window.sageApi.browseNetworkFolder();
                      if (picked) setNetworkPath(picked);
                    }}
                  >
                    Chọn…
                  </button>
                )}
                <Switch label="Lưu cả lên ổ Network" checked={useNetwork} onChange={setUseNetwork} />
              </div>
            </div>
          </div>
        )}

        {error && <Notice tone="error">{error}</Notice>}

        <button
          type="button"
          className="btn btn-primary btn-large"
          disabled={!choice || busy || restarting}
          onClick={submit}
        >
          {restarting ? 'Đang mở lại app' : busy ? 'Đang chuẩn bị' : 'Tiếp tục'}
        </button>
      </div>
    </FullScreenPanel>
  );
};

const Choice: React.FC<{
  icon: React.ReactNode;
  title: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
}> = ({ icon, title, detail, checked, disabled, onSelect }) => (
  <button
    type="button"
    role="radio"
    aria-checked={checked}
    disabled={disabled}
    className="row choice"
    onClick={onSelect}
  >
    <span className="row-icon">{icon}</span>
    <span className="row-text">
      <span className="row-title">{title}</span>
      {detail && <span className="row-detail">{detail}</span>}
    </span>
    <span className="radio" aria-hidden="true" />
  </button>
);
