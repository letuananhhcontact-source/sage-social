import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NetworkLinkState } from '../src/shared/types';
import { NetworkHealthMonitor } from '../src/main/services/networkHealth';

type Probe = { reachable: boolean; writable: boolean; error?: string };
const UP: Probe = { reachable: true, writable: true };
const DOWN: Probe = { reachable: false, writable: false, error: 'không phản hồi' };

describe('NetworkHealthMonitor', () => {
  let link: Probe;
  let busy: boolean;
  let probes: number;
  let states: NetworkLinkState[];
  let monitor: NetworkHealthMonitor;

  beforeEach(() => {
    vi.useFakeTimers();
    link = UP;
    busy = false;
    probes = 0;
    states = [];
    monitor = new NetworkHealthMonitor({
      probe: async () => {
        probes += 1;
        return link;
      },
      isBusy: () => busy,
      onChange: (next, previous) => {
        if (next.state !== previous) states.push(next.state);
      }
    });
  });

  afterEach(() => {
    monitor.stop();
    vi.useRealTimers();
  });

  it('never reports offline for one failed check', async () => {
    monitor.start('online');
    link = DOWN;
    await vi.advanceTimersByTimeAsync(11_000);
    link = UP;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(states).toEqual(['unstable', 'online']);
  });

  it('goes offline only after repeated failures over at least 20 seconds', async () => {
    monitor.start('online');
    link = DOWN;
    await vi.advanceTimersByTimeAsync(18_000);
    expect(monitor.getState()).toBe('unstable');
    await vi.advanceTimersByTimeAsync(40_000);
    expect(monitor.getState()).toBe('offline');
  });

  it('waits longer when a sync is keeping the share busy', async () => {
    const offlineAfter = async (): Promise<number> => {
      monitor.start('online');
      link = DOWN;
      let waited = 0;
      while (monitor.getState() !== 'offline' && waited < 300_000) {
        await vi.advanceTimersByTimeAsync(1_000);
        waited += 1_000;
      }
      monitor.stop();
      return waited;
    };
    const idle = await offlineAfter();
    link = UP;
    busy = true;
    expect(await offlineAfter()).toBeGreaterThanOrEqual(idle);
  });

  it('reconnects by itself, and only after two good checks', async () => {
    monitor.start('offline');
    link = DOWN;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(monitor.getState()).toBe('offline');
    link = UP;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(monitor.getState()).toBe('online');
    expect(states).toEqual(['online']);
  });

  it('gives the network time to come back after sleep', async () => {
    monitor.start('online');
    monitor.suspend();
    link = DOWN;
    const before = probes;
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(probes).toBe(before);
    monitor.resume();
    await vi.advanceTimersByTimeAsync(24_000);
    expect(monitor.getState()).not.toBe('offline');
    link = UP;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(monitor.getState()).toBe('online');
  });

  it('never runs two checks at once, even when one hangs', async () => {
    let running = 0;
    let peak = 0;
    const slow = new NetworkHealthMonitor({
      probe: async () => {
        running += 1;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 45_000));
        running -= 1;
        return DOWN;
      },
      onChange: () => {}
    });
    slow.start('online');
    for (let i = 0; i < 10; i += 1) {
      slow.reportIoFailure();
      void slow.checkNow();
      await vi.advanceTimersByTimeAsync(9_000);
    }
    slow.stop();
    expect(peak).toBe(1);
  });
});
