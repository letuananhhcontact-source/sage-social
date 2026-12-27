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
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <div
      className="liquid-glass-strong no-drag"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 44,
        zIndex: 40,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '0 12px',
        borderRadius: 14
      }}
    >
      <Search size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
      <input
        ref={inputRef}
        type="text"
        value={query}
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
        placeholder="Tìm trong trang..."
        style={{
          flex: 1,
          border: 'none',
          background: 'transparent',
          color: 'var(--text-primary)',
          fontSize: 13,
          outline: 'none'
        }}
      />
      {query && (
        <span
          style={{
            fontSize: 11.5,
            fontFamily: 'var(--font-mono)',
            color: 'var(--text-muted)',
            paddingRight: 4
          }}
        >
          {result.matches > 0 ? `${result.activeMatchOrdinal}/${result.matches}` : '0/0'}
        </span>
      )}
      <button type="button" className="glass-icon-btn" style={{ width: 26, height: 26 }} onClick={onPrev}>
        <ChevronUp size={14} />
      </button>
      <button type="button" className="glass-icon-btn" style={{ width: 26, height: 26 }} onClick={onNext}>
        <ChevronDown size={14} />
      </button>
      <button type="button" className="glass-icon-btn" style={{ width: 26, height: 26 }} onClick={onClose}>
        <X size={14} />
      </button>
    </div>
  );
};
