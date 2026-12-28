import React, { useState } from 'react';
import type { ScreenPickerRequest } from '@shared/types';
import { Switch } from '../ui/Controls';
import { Sheet } from '../ui/Sheet';

interface ScreenPickerModalProps {
  request: ScreenPickerRequest;
  backdrop: string | null;
  onResolve: (selection: { sourceId: string; withAudio: boolean } | null) => void;
}

export const ScreenPickerModal: React.FC<ScreenPickerModalProps> = ({
  request,
  backdrop,
  onResolve
}) => {
  const [selectedId, setSelectedId] = useState(request.sources[0]?.id || '');
  const [withAudio, setWithAudio] = useState(true);

  return (
    <Sheet
      title="Chia sẻ màn hình"
      subtitle={`Trong cuộc gọi của ${request.accountName}`}
      width={680}
      backdrop={backdrop}
      onClose={() => onResolve(null)}
      footer={
        <>
          <div className="inline-switch">
            <Switch label="Kèm âm thanh máy tính" checked={withAudio} onChange={setWithAudio} />
            <span>Kèm âm thanh máy tính</span>
          </div>
          <span className="spacer" />
          <button type="button" className="btn" onClick={() => onResolve(null)}>
            Hủy
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!selectedId}
            onClick={() => onResolve({ sourceId: selectedId, withAudio })}
          >
            Chia sẻ
          </button>
        </>
      }
    >
      <div className="sources" role="radiogroup" aria-label="Màn hình hoặc cửa sổ">
        {request.sources.map((source) => (
          <button
            key={source.id}
            type="button"
            role="radio"
            aria-checked={source.id === selectedId}
            className="source"
            onClick={() => setSelectedId(source.id)}
          >
            <img src={source.thumbnailDataUrl} alt="" />
            <span>{source.name}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
};
