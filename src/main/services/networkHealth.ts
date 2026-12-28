import type { NetworkLinkInfo, NetworkLinkState } from '@shared/types';
import type { PathAccessResult } from './networkDrive';

export interface NetworkHealthTimings {
  /** Interval between light probes while the share is healthy. */
  onlineIntervalMs: number;
  /** Quick re-check interval once a probe has failed. */
  unstableIntervalMs: number;
  /** Reconnect back-off while the share is considered down. */
  offlineBackoffMs: number[];
  probeTimeoutMs: number;
  /** Timeout while a sync is saturating the link, or while re-checking a shaky one. */
  patientTimeoutMs: number;
  /** A write probe runs at most this often; other probes only read. */
  deepProbeEveryMs: number;
  /** Both must be exceeded before the share counts as offline. */
  failuresBeforeOffline: number;
  silenceBeforeOfflineMs: number;
  /** After sleep/resume Windows needs time to restore mapped drives. */
  resumeGraceMs: number;
}

export const DEFAULT_HEALTH_TIMINGS: NetworkHealthTimings = {
  onlineIntervalMs: 10_000,
  unstableIntervalMs: 2_000,
  offlineBackoffMs: [3_000, 5_000, 8_000, 15_000, 30_000],
  probeTimeoutMs: 5_000,
  patientTimeoutMs: 9_000,
  deepProbeEveryMs: 60_000,
  failuresBeforeOffline: 4,
  silenceBeforeOfflineMs: 20_000,
  resumeGraceMs: 30_000
};

export interface NetworkHealthOptions {
  probe: (request: { deep: boolean; timeoutMs: number }) => Promise<PathAccessResult>;
  isBusy?: () => boolean;
  onChange: (next: NetworkLinkInfo, previous: NetworkLinkState) => void;
  onHealthyTick?: () => void;
  timings?: Partial<NetworkHealthTimings>;
}

/**
 * Tracks whether the Network Drive is usable without over-reacting to short SMB hiccups.
 *
 *   online --1 failed probe--> unstable --4 failures AND 20s of silence--> offline
 *   unstable --1 good probe--> online      offline --2 good probes--> online
 *
 * `unstable` never interrupts the user; `offline` keeps retrying by itself with back-off.
 */
export class NetworkHealthMonitor {
  private readonly options: NetworkHealthOptions;
  private readonly timings: NetworkHealthTimings;
  private state: NetworkLinkState = 'online';
  private failures = 0;
  private successes = 0;
  private attempt = 0;
  private lastOkAt = 0;
  private lastDeepAt = 0;
  private stateSince = 0;
  private graceUntil = 0;
  private nextRetryAt = 0;
  private reason = '';
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private suspended = false;
  private inFlight: Promise<NetworkLinkInfo> | null = null;

  constructor(options: NetworkHealthOptions) {
    this.options = options;
    this.timings = { ...DEFAULT_HEALTH_TIMINGS, ...(options.timings || {}) };
  }

  isRunning(): boolean {
    return this.running;
  }

  getState(): NetworkLinkState {
    return this.state;
  }

  getInfo(): NetworkLinkInfo {
    return {
      state: this.state,
      since: this.stateSince ? new Date(this.stateSince).toISOString() : undefined,
      lastOkAt: this.lastOkAt ? new Date(this.lastOkAt).toISOString() : undefined,
      nextRetryAt:
        this.state === 'offline' && this.nextRetryAt
          ? new Date(this.nextRetryAt).toISOString()
          : undefined,
      attempt: this.attempt,
      reason: this.reason || undefined
    };
  }

  /** `initialState` is `offline` when the user chose to work before the share came up. */
  start(initialState: NetworkLinkState = 'online'): void {
    if (this.running) return;
    this.running = true;
    this.suspended = false;
    this.failures = 0;
    this.successes = 0;
    this.attempt = 0;
    this.reason = '';
    this.graceUntil = 0;
    const now = Date.now();
    this.lastOkAt = initialState === 'online' ? now : 0;
    this.lastDeepAt = initialState === 'online' ? now : 0;
    this.state = initialState;
    this.stateSince = now;
    this.schedule(initialState === 'online' ? this.timings.onlineIntervalMs : 0);
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  suspend(): void {
    this.suspended = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  resume(): void {
    if (!this.running) return;
    this.suspended = false;
    this.failures = 0;
    this.attempt = 0;
    this.graceUntil = Date.now() + this.timings.resumeGraceMs;
    this.schedule(this.timings.unstableIntervalMs);
  }

  /** A real read/write failed: check right away instead of waiting for the next tick. */
  reportIoFailure(): void {
    if (this.running && !this.suspended) this.schedule(0);
  }

  async checkNow(): Promise<NetworkLinkInfo> {
    this.attempt = 0;
    return this.tick();
  }

  private schedule(delayMs: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.running || this.suspended) return;
    this.nextRetryAt = Date.now() + delayMs;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tick();
    }, delayMs);
  }

  private tick(): Promise<NetworkLinkInfo> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.runTick().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async runTick(): Promise<NetworkLinkInfo> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const busy = Boolean(this.options.isBusy?.());
    const deep =
      this.state !== 'online' || Date.now() - this.lastDeepAt >= this.timings.deepProbeEveryMs;

    let access: PathAccessResult;
    try {
      access = await this.options.probe({
        deep,
        timeoutMs:
          busy || this.state !== 'online'
            ? this.timings.patientTimeoutMs
            : this.timings.probeTimeoutMs
      });
    } catch (err) {
      access = {
        reachable: false,
        writable: false,
        error: err instanceof Error ? err.message : String(err)
      };
    }

    if (!this.running || this.suspended) return this.getInfo();

    if (access.reachable && access.writable) {
      this.handleSuccess(deep);
    } else {
      this.handleFailure(access.error || '', busy);
    }
    return this.getInfo();
  }

  private handleSuccess(deep: boolean): void {
    const now = Date.now();
    this.failures = 0;
    this.lastOkAt = now;
    if (deep) this.lastDeepAt = now;

    if (this.state === 'online') {
      this.schedule(this.timings.onlineIntervalMs);
      this.options.onHealthyTick?.();
      return;
    }

    this.successes += 1;
    // A share that was really down must answer twice, so a flapping link cannot
    // bounce the UI between "offline" and "back online".
    if (this.state === 'offline' && this.successes < 2) {
      this.schedule(Math.min(1_000, this.timings.unstableIntervalMs));
      return;
    }
    this.attempt = 0;
    this.reason = '';
    this.schedule(this.timings.onlineIntervalMs);
    this.transition('online');
  }

  private handleFailure(reason: string, busy: boolean): void {
    const now = Date.now();
    this.failures += 1;
    this.successes = 0;
    this.reason = reason;

    if (this.state === 'offline') {
      const steps = this.timings.offlineBackoffMs;
      const delay = steps[Math.min(this.attempt, steps.length - 1)];
      this.attempt += 1;
      this.schedule(delay);
      this.options.onChange(this.getInfo(), 'offline');
      return;
    }

    const neededFailures = this.timings.failuresBeforeOffline * (busy ? 2 : 1);
    const silentFor = now - this.lastOkAt;
    if (
      this.failures >= neededFailures &&
      silentFor >= this.timings.silenceBeforeOfflineMs &&
      now >= this.graceUntil
    ) {
      this.attempt = 1;
      this.schedule(this.timings.offlineBackoffMs[0]);
      this.transition('offline');
      return;
    }

    this.schedule(this.timings.unstableIntervalMs);
    if (this.state !== 'unstable') this.transition('unstable');
  }

  private transition(next: NetworkLinkState): void {
    const previous = this.state;
    this.state = next;
    this.stateSince = Date.now();
    this.successes = 0;
    this.options.onChange(this.getInfo(), previous);
  }
}
