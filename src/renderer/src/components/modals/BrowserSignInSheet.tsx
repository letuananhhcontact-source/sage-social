import React from 'react';
import { LoaderCircle } from 'lucide-react';
import type { BrowserSignInState } from '@shared/types';
import { Notice } from '../ui/Controls';
import { Sheet } from '../ui/Sheet';

interface BrowserSignInSheetProps {
  state: BrowserSignInState;
  backdrop: string | null;
  onFinish: () => void;
  onCancel: () => void;
}

export const BrowserSignInSheet: React.FC<BrowserSignInSheetProps> = ({
  state,
  backdrop,
  onFinish,
  onCancel
}) => {
  const { accountName, siteName, browserName, phase, askedByGoogle, detectsSignIn, message } = state;
  const progress =
    phase === 'opening'
      ? `Đang mở ${browserName}`
      : phase === 'finishing'
        ? `Đang đưa ${accountName} về Sage`
        : `Đang chờ bạn đăng nhập trong ${browserName}`;

  // No way out by a stray click beside it: that would close the window being signed in to.
  return (
    <Sheet
      title={`Đăng nhập ${accountName} bằng ${browserName}`}
      width={520}
      backdrop={backdrop}
      footer={
        <>
          <button
            type="button"
            className="btn"
            disabled={phase === 'finishing'}
            onClick={onCancel}
          >
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={phase !== 'waiting'}
            onClick={onFinish}
          >
            Tôi đã đăng nhập xong
          </button>
        </>
      }
    >
      <p className="sheet-text">
        {askedByGoogle && 'Google không cho đăng nhập bên trong ứng dụng khác. '}
        Hãy đăng nhập {siteName} trong cửa sổ {browserName} vừa mở, bằng Google hay cách nào cũng
        được.{' '}
        {detectsSignIn
          ? 'Đăng nhập xong, Sage tự nhận tài khoản và đóng cửa sổ đó.'
          : 'Đăng nhập xong, quay lại đây và bấm nút bên dưới.'}
      </p>
      <p className="help">
        Cửa sổ này tách khỏi {browserName} bạn đang dùng. Sage chỉ lấy phiên của {siteName} rồi xóa
        phần còn lại, không giữ tài khoản Google hay mật khẩu.
      </p>
      {message && <Notice tone="warn">{message}</Notice>}
      <div className="loading-line" role="status">
        <LoaderCircle size={16} className="spin" /> {progress}
      </div>
    </Sheet>
  );
};
