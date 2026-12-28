import React, { useEffect, useRef } from 'react';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type { FindResultInfo } from '@shared/types';

interface FindBarProps {
  query: string;
  result: FindResultInfo;
  onChange: (value: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

export const FindBar: React.FC<FindBarProps> = ({
  query,
  result,
  onChange,
  onNext,
  onPrev,
  onClose
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.select();
  }, []);

  return (
    <div className="findbar" role="search">
      <Search size={14} />
      <input
        ref={inputRef}
        autoFocus
        type="text"
        value={query}
        aria-label="Tìm trong trang"
        placeholder="Tìm trong trang"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (e.shiftKey) onPrev();
            else onNext();
          } else if (e.key === 'Escape') {
            onClose();
          }
        }}
      />
      {query && (
        <span className="findbar-count">
          {result.matches > 0 ? `${result.activeMatchOrdinal}/${result.matches}` : 'Không có'}
        </span>
      )}
      <button type="button" className="icon-btn" aria-label="Kết quả trước" onClick={onPrev}>
        <ChevronUp size={16} />
      </button>
      <button type="button" className="icon-btn" aria-label="Kết quả sau" onClick={onNext}>
        <ChevronDown size={16} />
      </button>
      <button type="button" className="icon-btn" aria-label="Đóng tìm kiếm" onClick={onClose}>
        <X size={15} />
      </button>
    </div>
  );
};
