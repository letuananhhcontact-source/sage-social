import React from 'react';
import { LiquidSlidingGroup, type LiquidStretchIntensity } from '../liquid/LiquidSlidingGroup';

interface SwitchProps {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (value: boolean) => void;
}

export const Switch: React.FC<SwitchProps> = ({ checked, label, disabled, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    className="switch"
    onClick={() => onChange(!checked)}
  >
    <span className="switch-knob" />
  </button>
);

export interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
}

interface SegmentedProps<T extends string> {
  value: T;
  options: SegmentOption<T>[];
  label: string;
  stretch?: LiquidStretchIntensity;
  onChange: (value: T) => void;
}

export function Segmented<T extends string>({
  value,
  options,
  label,
  stretch,
  onChange
}: SegmentedProps<T>): React.ReactElement {
  return (
    <LiquidSlidingGroup
      activeId={value}
      axis="horizontal"
      radius={13}
      stretchIntensity={stretch}
      className="segmented"
      role="radiogroup"
      label={label}
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={option.id === value}
          data-liquid-id={option.id}
          className="segment"
          onClick={() => onChange(option.id)}
        >
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </LiquidSlidingGroup>
  );
}

interface GroupProps {
  title?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

/** A titled, rounded list of rows, as in System Settings. */
export const Group: React.FC<GroupProps> = ({ title, footer, children }) => (
  <section className="group-wrap">
    {title && <h3 className="group-title">{title}</h3>}
    <div className="group">{children}</div>
    {footer && <p className="group-footer">{footer}</p>}
  </section>
);

interface RowProps {
  icon?: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  children?: React.ReactNode;
}

export const Row: React.FC<RowProps> = ({ icon, title, detail, children }) => (
  <div className="row">
    {icon && <div className="row-icon">{icon}</div>}
    <div className="row-text">
      <div className="row-title">{title}</div>
      {detail && <div className="row-detail">{detail}</div>}
    </div>
    {children && <div className="row-control">{children}</div>}
  </div>
);

export const Notice: React.FC<{ tone: 'error' | 'warn' | 'ok'; children: React.ReactNode }> = ({
  tone,
  children
}) => (
  <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
    {children}
  </div>
);
