import React, { useState } from 'react';
import { Monitor, Volume2 } from 'lucide-react';
import type { ScreenPickerRequest } from '@shared/types';
import { GlassModalFrame } from './GlassModalFrame';

interface ScreenPickerModalProps {
  request: ScreenPickerRequest;
  backdropDataUrl: string | null;
  onResolve: (selection: { sourceId: string; withAudio: boolean } | null) => void;
}

export const ScreenPickerModal: React.FC<ScreenPickerModalProps> = ({
  request,
  backdropDataUrl,
  onResolve
}) => {
  const [selectedId, setSelectedId] = useState<string>(request.sources[0]?.id || '');
  const [withAudio, setWithAudio] = useState(true);

  return (
    <GlassModalFrame
      title={`Chia sẻ màn hình — ${request.accountName}`}
      subtitle="Chọn toàn màn hình hoặc một cửa sổ ứng dụng để chia sẻ trong cuộc gọi."
      maxWidth={680}
      backdropDataUrl={backdropDataUrl}
      onClose={() => onResolve(null)}
    >
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(185px, 1fr))',
          gap: 12
        }}
      >
        {request.sources.map((src) => {
          const active = src.id === selectedId;
          return (
            <button
              key={src.id}
              type="button"
              onClick={() => setSelectedId(src.id)}
              style={{
                borderRadius: 15,
                padding: 8,
                textAlign: 'left',
                cursor: 'pointer',
                background: active
                  ? 'rgba(var(--platform-rgb), 0.16)'
                  : 'var(--glass-card-bg)',
                border: active
                  ? '1.5px solid var(--picker-active-border)'
                  : '1px solid var(--glass-card-border)',
                boxShadow: active
                  ? '0 0 0 3px rgba(var(--platform-rgb), 0.14)'
                  : 'var(--glass-card-shadow)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                transition: 'all 0.18s ease'
              }}
            >
              <img
                src={src.thumbnailDataUrl}
                alt={src.name}
                style={{
                  width: '100%',
                  height: 102,
                  objectFit: 'cover',
                  borderRadius: 10,
                  background: '#090d1a'
                }}
              />
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 12,
                  fontWeight: active ? 650 : 500,
                  color: 'var(--text-primary)'
                }}
              >
                <Monitor size={13} style={{ flexShrink: 0, opacity: 0.75 }} />
                <span
                  style={{
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {src.name}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingTop: 8,
          borderTop: '1px solid var(--divider)'
        }}
      >
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12.5,
            color: 'var(--text-secondary)',
            cursor: 'pointer'
          }}
        >
          <input
            type="checkbox"
            checked={withAudio}
            onChange={(e) => setWithAudio(e.target.checked)}
            style={{ width: 16, height: 16, accentColor: '#0068FF' }}
          />
          <Volume2 size={15} />
          <span>Chia sẻ kèm âm thanh hệ thống</span>
        </label>

        <div style={{ display: 'flex', gap: 10 }}>
          <button type="button" className="glass-btn" onClick={() => onResolve(null)}>
            Hủy
          </button>
          <button
            type="button"
            className="glass-btn glass-btn-primary"
            disabled={!selectedId}
            onClick={() => onResolve({ sourceId: selectedId, withAudio })}
          >
            Bắt đầu chia sẻ
          </button>
        </div>
      </div>
    </GlassModalFrame>
  );
};
