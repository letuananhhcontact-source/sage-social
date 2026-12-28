import React, { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CircleCheck, HardDrive, LoaderCircle, Server, TriangleAlert } from 'lucide-react';
import type {
  TransferDirection,
  TransferPlan,
  TransferProgress,
  TransferResult
} from '@shared/types';
import { errorText, formatBytes } from '../../lib/format';
import { PlatformIcon } from '../icons/PlatformIcons';
import { Notice } from '../ui/Controls';
import { Sheet } from '../ui/Sheet';

interface TransferSheetProps {
  direction: TransferDirection;
  networkPath: string;
  progress: TransferProgress | null;
  backdrop: string | null;
  onSwitchOnly: (networkPath: string) => Promise<void>;
  onClose: () => void;
}

export const TransferSheet: React.FC<TransferSheetProps> = ({
  direction,
  networkPath: savedPath,
  progress,
  backdrop,
  onSwitchOnly,
  onClose
}) => {
  const toLocal = direction === 'to-local';
  const [networkPath, setNetworkPath] = useState(savedPath);
  const [plan, setPlan] = useState<TransferPlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [running, setRunning] = useState(Boolean(progress));
  const [cancelling, setCancelling] = useState(false);
  const [result, setResult] = useState<TransferResult | null>(null);

  const check = useCallback(async () => {
    if (!networkPath) return;
    setResult(null);
    setPlanning(true);
    try {
      setPlan(await window.sageApi.planTransfer(direction, networkPath));
    } finally {
      setPlanning(false);
    }
  }, [direction, networkPath]);

  useEffect(() => {
    if (!running) void check();
    // Only the chosen folder decides when to check again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [check]);

  const start = async (): Promise<void> => {
    setRunning(true);
    setCancelling(false);
    setResult(null);
    try {
      setResult(await window.sageApi.startTransfer(direction, networkPath));
    } catch (err) {
      setResult({
        success: false,
        direction,
        accountsMoved: 0,
        mediaFiles: 0,
        copiedBytes: 0,
        sourcePath: '',
        targetPath: '',
        error: errorText(err, 'Chưa chuyển được dữ liệu.')
      });
    } finally {
      setRunning(false);
    }
  };

  const title = toLocal ? 'Chuyển dữ liệu về máy này' : 'Chuyển dữ liệu lên ổ Network';

  if (running) {
    const percent = Math.round((progress?.ratio ?? 0) * 100);
    return (
      <Sheet title={title} width={480} backdrop={backdrop}>
        <div className="transfer-run">
          <TransferRoute direction={direction} />
          <div
            className="progress"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={title}
          >
            <span style={{ width: `${Math.max(2, percent)}%` }} />
          </div>
          <div className="transfer-status">
            <strong>
              {progress?.waitingForNetwork
                ? 'Ổ Network ngắt kết nối. Sẽ chuyển tiếp khi có mạng lại.'
                : progress?.label || 'Đang chuẩn bị'}
            </strong>
            <span>{percent}%</span>
          </div>
          {progress?.detail && <p className="mono-line">{progress.detail}</p>}
          <button
            type="button"
            className="btn"
            disabled={cancelling || progress?.phase === 'finishing'}
            onClick={() => {
              setCancelling(true);
              void window.sageApi.cancelTransfer();
            }}
          >
            {cancelling ? 'Đang dừng' : 'Dừng'}
          </button>
        </div>
      </Sheet>
    );
  }

  if (result?.success) {
    return (
      <Sheet
        title={toLocal ? 'Dữ liệu đã nằm trên máy này' : 'Dữ liệu đã nằm trên ổ Network'}
        width={480}
        backdrop={backdrop}
        onClose={onClose}
        footer={
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Xong
          </button>
        }
      >
        <div className="result-line">
          <CircleCheck size={22} className="tone-text-ok" />
          <p>
            Đã chuyển {result.accountsMoved} tài khoản và {result.mediaFiles} tệp. App đang lưu tại{' '}
            <code>{result.targetPath}</code>.
          </p>
        </div>
        <p className="help">
          Bản gốc tại <code>{result.sourcePath}</code> vẫn còn nguyên.
          {toLocal &&
            ' Khoan xóa: ảnh và tệp cũ trong Zalo có thể vẫn mở từ ổ Network.'}
        </p>
      </Sheet>
    );
  }

  const failure = result?.cancelled
    ? 'Đã dừng. Dữ liệu gốc còn nguyên, app vẫn lưu ở chỗ cũ. Lần sau sẽ chép tiếp phần còn thiếu.'
    : result?.error || plan?.error;

  return (
    <Sheet
      title={title}
      width={540}
      backdrop={backdrop}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn-plain"
            disabled={planning || (!toLocal && !plan)}
            title="Đổi nơi lưu ngay, không chép ảnh và tệp"
            onClick={async () => {
              await onSwitchOnly(networkPath);
              onClose();
            }}
          >
            Chỉ đổi nơi lưu
          </button>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Hủy
          </button>
          {plan && !plan.ok ? (
            <button type="button" className="btn btn-primary" disabled={planning} onClick={check}>
              Kiểm tra lại
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={!plan?.ok || planning}
              onClick={start}
            >
              Chuyển hết dữ liệu
            </button>
          )}
        </>
      }
    >
      <TransferRoute direction={direction} />

      {!toLocal && (
        <div className="path-row">
          <code>{networkPath || 'Chưa chọn thư mục trên ổ Network'}</code>
          <button
            type="button"
            className="btn btn-small"
            onClick={async () => {
              const picked = await window.sageApi.browseNetworkFolder();
              if (picked) setNetworkPath(picked);
            }}
          >
            {networkPath ? 'Đổi…' : 'Chọn…'}
          </button>
        </div>
      )}

      {failure && <Notice tone={result?.cancelled ? 'warn' : 'error'}>{failure}</Notice>}

      {planning && (
        <div className="loading-line">
          <LoaderCircle size={16} className="spin" /> Đang tính dung lượng
        </div>
      )}

      {plan && plan.accounts.length > 0 && !planning && (
        <div className="group">
          {plan.accounts.map((account) => (
            <div className="row" key={account.id}>
              <div className="row-icon">
                <PlatformIcon platform={account.platform} size={20} active />
              </div>
              <div className="row-text">
                <div className="row-title">{account.name}</div>
                {account.newerCopyFrom && (
                  <div className="row-detail tone-text-warn">
                    <TriangleAlert size={12} /> Ổ Network có bản mới hơn, từ máy{' '}
                    {account.newerCopyFrom}. Bản đó sẽ được cất vào Bản lưu.
                  </div>
                )}
              </div>
              <div className="row-value">
                {account.upToDate
                  ? toLocal
                    ? 'Đã có trên máy'
                    : 'Chưa có dữ liệu'
                  : formatBytes(account.bytes)}
              </div>
            </div>
          ))}
          <div className="row">
            <div className="row-text">
              <div className="row-title">Ảnh, video và tệp đã tải</div>
            </div>
            <div className="row-value">
              {plan.mediaFiles > 0
                ? `${plan.mediaFiles} tệp, ${formatBytes(plan.mediaBytes)}`
                : 'Không có'}
            </div>
          </div>
        </div>
      )}

      {plan?.ok && !planning && (
        <p className="help">
          Cần {formatBytes(plan.totalBytes)}, ổ đích còn trống {formatBytes(plan.freeBytes)}. Các tài
          khoản sẽ đóng trong lúc chuyển rồi tự mở lại. App chỉ sao chép, không xóa bản gốc.
          {plan.staying.length > 0 &&
            ` Dữ liệu của ${plan.staying.join(', ')} do ứng dụng riêng giữ trên máy này nên không chuyển.`}
        </p>
      )}
    </Sheet>
  );
};

const TransferRoute: React.FC<{ direction: TransferDirection }> = ({ direction }) => {
  const network = (
    <span className="route-end">
      <Server size={22} /> Ổ Network
    </span>
  );
  const local = (
    <span className="route-end">
      <HardDrive size={22} /> Máy này
    </span>
  );
  return (
    <div className="route">
      {direction === 'to-local' ? network : local}
      <ArrowRight size={18} className="muted" />
      {direction === 'to-local' ? local : network}
    </div>
  );
};
