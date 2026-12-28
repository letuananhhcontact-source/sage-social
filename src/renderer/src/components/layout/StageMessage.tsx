import React from 'react';
import {
  Download,
  LoaderCircle,
  PictureInPicture2,
  Plus,
  RotateCw,
  TriangleAlert
} from 'lucide-react';
import { accountKind, desktopAppOf, PLATFORMS } from '@shared/platforms';
import type { AccountRuntimeStatus, PlatformId, SocialAccount } from '@shared/types';
import { PlatformIcon } from '../icons/PlatformIcons';

interface StageMessageProps {
  platform: PlatformId;
  account: SocialAccount | null;
  status?: AccountRuntimeStatus;
  onAddAccount: () => void;
  onRetry: () => void;
  onAttach: () => void;
  onChooseZalo: () => void;
  onDownloadApp: (variantId: string) => void;
}

/** What the stage shows whenever no account window covers it. */
export const StageMessage: React.FC<StageMessageProps> = ({
  platform,
  account,
  status,
  onAddAccount,
  onRetry,
  onAttach,
  onChooseZalo,
  onDownloadApp
}) => {
  if (!account) {
    const { name, variants } = PLATFORMS[platform];
    return (
      <div className="stage-message">
        <PlatformIcon platform={platform} size={56} active />
        <h2>Thêm tài khoản {name}</h2>
        <p>
          {accountKind({ platform, variantId: variants[0].id }) === 'web'
            ? 'Mỗi tài khoản có phiên đăng nhập riêng, mở cùng lúc mà không ảnh hưởng nhau.'
            : variants[0].description}
        </p>
        <button type="button" className="btn btn-primary btn-large" onClick={onAddAccount}>
          <Plus size={16} /> Thêm tài khoản
        </button>
      </div>
    );
  }

  const kind = accountKind(account);
  const native = kind !== 'web';
  const app = desktopAppOf(account);
  const problem = status?.nativeError || status?.mountError;
  if (app && status?.nativeMissing) {
    return (
      <div className="stage-message">
        <PlatformIcon platform={platform} size={56} active />
        <h2>Máy này chưa cài {app.name}</h2>
        <p>Cài {app.name} từ trang chính thức, rồi mở lại tài khoản này.</p>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onDownloadApp(app.variantId)}
          >
            <Download size={15} /> Mở trang tải {app.name}
          </button>
          <button type="button" className="btn" onClick={onRetry}>
            Đã cài xong
          </button>
        </div>
      </div>
    );
  }

  if (problem) {
    return (
      <div className="stage-message">
        <TriangleAlert size={34} className="tone-text-warn" />
        <h2>Chưa mở được {account.name}</h2>
        <p>{problem}</p>
        <div className="btn-row">
          <button type="button" className="btn btn-primary" onClick={onRetry}>
            <RotateCw size={15} /> Thử lại
          </button>
          {kind === 'zalo-pc' && (
            <button type="button" className="btn" onClick={onChooseZalo}>
              Chọn Zalo.exe…
            </button>
          )}
        </div>
      </div>
    );
  }

  if (native && status?.nativeDetached) {
    return (
      <div className="stage-message">
        <PictureInPicture2 size={34} className="muted" />
        <h2>{account.name} đang ở cửa sổ riêng</h2>
        <button type="button" className="btn btn-primary" onClick={onAttach}>
          Ghép vào cửa sổ này
        </button>
      </div>
    );
  }

  if (native && status?.mounted && !status.loading) return null;

  // An app that was quit, by its own menu or in the notification area, stays closed.
  if (native && !status?.loading) {
    return (
      <div className="stage-message">
        <PlatformIcon platform={platform} size={56} active />
        <h2>{account.name} đang đóng</h2>
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          Mở {PLATFORMS[platform].name}
        </button>
      </div>
    );
  }

  return (
    <div className="stage-message">
      <LoaderCircle size={26} className="spin muted" />
      <h2>Đang mở {account.name}</h2>
      {platform === 'line' && native && <p>LINE kiểm tra bản mới trước nên mất khoảng 10 giây.</p>}
    </div>
  );
};
