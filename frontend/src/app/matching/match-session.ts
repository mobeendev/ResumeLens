import { inject, Service, signal } from '@angular/core';
import { Api, errorMessage } from '../api';
import type { MatchResult } from '../comparison/comparison';
import type { JobDetail } from '../models';

export const defaults = { skills: 50, experience: 30, education: 20 };
type Weights = typeof defaults;
interface Run {
  source: string;
  weights: Weights;
  data?: MatchResult;
  busy?: boolean;
  error?: string;
  expired?: boolean;
}

function source(job: JobDetail) {
  return JSON.stringify([job.created_at, job.title, job.description, job.category_id, job.documents]);
}

/** Share an in-flight request and its results between admin views. No browser storage. */
@Service()
export class MatchSession {
  private api = inject(Api);
  private runs = signal(new Map<number, Run>());

  get(job: JobDetail) {
    const run = this.runs().get(job.id);
    return run?.source === source(job) ? run : undefined;
  }

  /** A sign-out or document replacement clears all results. Job edits clear just that job. */
  clear(id?: number) {
    if (id == null) this.runs.set(new Map());
    else this.runs.update(runs => {
      const next = new Map(runs);
      next.delete(id);
      return next;
    });
  }

  setWeights(job: JobDetail, weights: Weights) {
    const current = this.get(job);
    if (!current?.busy) this.save(job.id, { ...current, source: source(job), weights });
  }

  private save(id: number, run: Run) {
    this.runs.update(runs => new Map(runs).set(id, run));
  }

  run(job: JobDetail) {
    const current = this.get(job);
    if (current?.busy || !job.documents.length || !job.description.trim()) return;
    const pending = { source: source(job), weights: current?.weights ?? defaults, data: current?.data, busy: true };
    this.save(job.id, pending);
    // A late response must not restore cleared results after an edit or sign-out.
    const finish = (result: Partial<Run>) => {
      if (this.runs().get(job.id) === pending) this.save(job.id, { ...pending, ...result, busy: false });
    };
    this.api.matchJob(job.id, pending.weights).subscribe({
      next: data => finish({ data }),
      error: err => finish({ error: errorMessage(err), expired: err.status === 401 }),
    });
  }
}
