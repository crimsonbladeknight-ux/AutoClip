import { EventEmitter } from 'node:events';
import type { AutoClipDb, JobRecord } from '../infra/db.ts';
import type { ExternalAdapters } from '../infra/adapters.ts';
import {
  MIN_FREE_DISK_BYTES,
  type ErrorKind,
  type JobLane,
} from '../infra/quota-and-jobs.ts';

export interface AppEvent {
  type: 'job.claimed' | 'job.completed' | 'job.failed' | 'disk.low' | 'state.changed';
  timestamp: string;
  data: Record<string, unknown>;
}

export class JobExecutionError extends Error {
  readonly errorKind: ErrorKind;
  readonly minutesSincePublish?: number;

  constructor(message: string, errorKind: ErrorKind = 'transient', minutesSincePublish?: number) {
    super(message);
    this.errorKind = errorKind;
    this.minutesSincePublish = minutesSincePublish;
  }
}

export type JobHandler = (job: JobRecord, ctx: { db: AutoClipDb; adapters: ExternalAdapters }) => Promise<void>;

export class WorkerRunner {
  readonly db: AutoClipDb;
  readonly adapters: ExternalAdapters;
  readonly mediaRoot: string;
  readonly events = new EventEmitter();
  private readonly handlers = new Map<JobLane, JobHandler>();
  private readonly leaseMs: number;
  private readonly heartbeatMs: number;
  private readonly pollIntervalMs: number;
  private pollTimer: NodeJS.Timeout | null = null;
  private readonly inFlight = new Set<Promise<void>>();
  private stopped = false;

  constructor(params: {
    db: AutoClipDb;
    adapters: ExternalAdapters;
    mediaRoot: string;
    leaseMs?: number;
    heartbeatMs?: number;
    pollIntervalMs?: number;
  }) {
    this.db = params.db;
    this.adapters = params.adapters;
    this.mediaRoot = params.mediaRoot;
    this.leaseMs = params.leaseMs ?? 15_000;
    this.heartbeatMs = params.heartbeatMs ?? 5_000;
    this.pollIntervalMs = params.pollIntervalMs ?? 500;
  }

  registerHandler(lane: JobLane, handler: JobHandler): void {
    this.handlers.set(lane, handler);
  }

  emitEvent(type: AppEvent['type'], data: Record<string, unknown>): void {
    const evt: AppEvent = {
      type,
      timestamp: new Date(this.adapters.clock.nowMs()).toISOString(),
      data,
    };
    this.events.emit('event', evt);
  }

  /**
   * Recovers expired leases and runs one poll-and-claim cycle.
   * Returns the jobs claimed in this tick.
   */
  async tick(): Promise<JobRecord[]> {
    const nowMs = this.adapters.clock.nowMs();
    this.db.recoverStaleLeases(nowMs);

    const freeDiskBytes = await this.adapters.disk.freeBytes(this.mediaRoot);
    if (freeDiskBytes < MIN_FREE_DISK_BYTES) {
      this.emitEvent('disk.low', { freeDiskBytes, minRequiredBytes: MIN_FREE_DISK_BYTES });
    }

    const claimed = this.db.claimJobs({
      nowMs,
      freeDiskBytes,
      leaseMs: this.leaseMs,
    });

    for (const job of claimed) {
      this.emitEvent('job.claimed', { jobId: job.id, lane: job.lane, attempts: job.attempts });
      const task = this.executeJob(job);
      this.inFlight.add(task);
      task.finally(() => this.inFlight.delete(task));
    }

    return claimed;
  }

  /**
   * Deterministic helper: repeatedly claims and awaits in-flight jobs until idle.
   */
  async drain(maxRounds = 25): Promise<void> {
    for (let i = 0; i < maxRounds; i++) {
      const claimed = await this.tick();
      if (this.inFlight.size > 0) {
        await Promise.allSettled([...this.inFlight]);
      } else if (claimed.length === 0) {
        break;
      }
    }
  }

  private async executeJob(job: JobRecord): Promise<void> {
    const handler = this.handlers.get(job.lane);
    if (!handler) {
      this.db.failJob({
        jobId: job.id,
        lane: job.lane,
        attempt: job.attempts,
        errorKind: 'permanent',
        errorMessage: `No handler registered for lane "${job.lane}"`,
        nowMs: this.adapters.clock.nowMs(),
      });
      this.emitEvent('job.failed', { jobId: job.id, lane: job.lane, status: 'dead_letter' });
      return;
    }

    const hb = setInterval(() => {
      if (!this.stopped) {
        this.db.renewJobLease(job.id, this.adapters.clock.nowMs(), this.leaseMs);
      }
    }, this.heartbeatMs);
    hb.unref?.();

    try {
      await handler(job, { db: this.db, adapters: this.adapters });
      this.db.completeJob(job.id, this.adapters.clock.nowMs());
      this.emitEvent('job.completed', { jobId: job.id, lane: job.lane });
      this.emitEvent('state.changed', { reason: `job.completed:${job.lane}`, jobId: job.id });
    } catch (err) {
      const errorKind: ErrorKind = err instanceof JobExecutionError ? err.errorKind : 'transient';
      const minutesSincePublish =
        err instanceof JobExecutionError ? err.minutesSincePublish : undefined;
      const message = err instanceof Error ? err.message : String(err);
      const outcome = this.db.failJob({
        jobId: job.id,
        lane: job.lane,
        attempt: job.attempts,
        errorKind,
        errorMessage: message,
        nowMs: this.adapters.clock.nowMs(),
        minutesSincePublish,
      });
      this.emitEvent('job.failed', {
        jobId: job.id,
        lane: job.lane,
        status: outcome.status,
        error: message,
      });
      this.emitEvent('state.changed', { reason: `job.failed:${job.lane}`, jobId: job.id });
    } finally {
      clearInterval(hb);
    }
  }

  start(): void {
    this.stopped = false;
    this.db.recoverStaleLeases(this.adapters.clock.nowMs());
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    await Promise.allSettled([...this.inFlight]);
  }
}
