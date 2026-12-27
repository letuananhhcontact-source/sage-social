import { describe, expect, it } from 'vitest';
import { computeEmbeddedChildFrame } from '../src/main/services/win32Window';

describe('computeEmbeddedChildFrame', () => {
  it('aligns visible DWM frame flush inside stage with zero top overlap at 100% DPI', () => {
    const frame = computeEmbeddedChildFrame(98, 78, 1312, 728, 1);
    expect(frame.cropTopPx).toBe(0);
    expect(frame.sideInsetPx).toBe(6);
    expect(frame.x).toBe(92);
    expect(frame.y).toBe(78);
    expect(frame.width).toBe(1324);
    expect(frame.height).toBe(734);
    // Visible extended frame matches exact requested stage bounds
    expect(frame.x + frame.sideInsetPx).toBe(98);
    expect(frame.y + frame.cropTopPx).toBe(78);
    expect(frame.width - frame.sideInsetPx * 2).toBe(1312);
    expect(frame.height - frame.cropTopPx - frame.sideInsetPx).toBe(728);
  });

  it('respects measured DWM invisible frame insets accurately at 125% DPI', () => {
    const frame = computeEmbeddedChildFrame(123, 98, 1640, 910, 1.25, {
      left: 8,
      top: 0,
      right: 8,
      bottom: 8
    });
    expect(frame.x + 8).toBe(123);
    expect(frame.y).toBe(98);
    expect(frame.width - 16).toBe(1640);
    expect(frame.height - 8).toBe(910);
  });
});
