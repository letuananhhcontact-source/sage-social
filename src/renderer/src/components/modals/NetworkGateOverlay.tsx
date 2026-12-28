import React from 'react';
import { LoaderCircle, RotateCw, ServerOff } from 'lucide-react';
import type { NetworkGateState } from '@shared/types';
import { formatTime } from '../../lib/format';
import { FullScreenPanel } from '../ui/FullScreenPanel';

interface NetworkGateOverlayProps {
  gate: NetworkGateState;
  trafficLights: React.ReactNode;
  onReconnect: () => Promise<void>;
  onWorkOffline: () => Promise<void>;
  onBrowseNetworkFolder: () => Promise<void>;
  onSwitchToLocalMode: () => Promise<void>;
}

export const NetworkGateOverlay: React.FC<NetworkGateOverlayProps> = ({
  gate,
  trafficLights,
  onReconnect,
  onWorkOffline,
  onBrowseNetworkFolder,
  onSwitchToLocalMode
}) => {
  if (gate.mode === 'checking') {
    return (
      <FullScreenPanel trafficLights={trafficLights}>
        <div className="gate">
          <LoaderCircle size={28} className="spin muted" />
          <h1>Đang kết nối ổ Network</h1>
          <code>{gate.networkPath}</code>
        </div>
      </FullScreenPanel>
    );
  }

  const canWorkOffline = gate.mode === 'startup-blocked' && Boolean(gate.networkPath);
  return (
    <FullScreenPanel trafficLights={trafficLights}>
      <div className="gate">
        <ServerOff size={34} className="tone-text-warn" />
        <h1>Chưa kết nối được ổ Network</h1>
        <p>
          {canWorkOffline
            ? 'App tự thử lại và sẽ vào ngay khi có kết nối. Bạn cũng có thể mở tài khoản từ bản trên máy này, dữ liệu mới sẽ tự đồng bộ sau.'
            : 'App tự thử lại và sẽ mở lại tài khoản ngay khi có kết nối.'}
        </p>
        <div className="group gate-facts">
          <div className="row">
            <div className="row-text">
              <div className="row-title">Thư mục</div>
              <div className="row-detail">
                <code>{gate.networkPath || 'Chưa chọn'}</code>
              </div>
            </div>
            <button type="button" className="btn btn-small" onClick={onBrowseNetworkFolder}>
              Đổi…
            </button>
          </div>
          {gate.reason && (
            <div className="row">
              <div className="row-text">
                <div className="row-title">Lý do</div>
                <div className="row-detail">{gate.reason}</div>
              </div>
              {gate.lastCheckedAt && <div className="row-value">{formatTime(gate.lastCheckedAt)}</div>}
            </div>
          )}
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-primary btn-large"
            disabled={gate.retrying}
            onClick={onReconnect}
          >
            <RotateCw size={15} className={gate.retrying ? 'spin' : undefined} />
            {gate.retrying ? 'Đang thử lại' : 'Thử lại ngay'}
          </button>
          {canWorkOffline && (
            <button type="button" className="btn btn-large" onClick={onWorkOffline}>
              Mở từ bản trên máy
            </button>
          )}
        </div>
        <button type="button" className="btn btn-plain" onClick={onSwitchToLocalMode}>
          Ngừng dùng ổ Network
        </button>
      </div>
    </FullScreenPanel>
  );
};
