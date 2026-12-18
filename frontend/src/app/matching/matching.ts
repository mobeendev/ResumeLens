import { Component, computed, DestroyRef, inject, input, linkedSignal, output, signal } from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { Api, errorMessage, fileUrl, person } from '../api';
import { Comparison, MatchResult } from '../comparison/comparison';
import { DocumentInfo, Job } from '../models';
import { initials, MatchIcon } from './match-icon';

const defaults = { skills: 50, experience: 30, education: 20 };
type Factor = keyof typeof defaults;

@Component({
  selector: 'app-matching',
  imports: [Comparison, MatchIcon],
  templateUrl: './matching.html',
  styleUrl: './matching.css',
})
export class Matching {
  jobs = input.required<Job[]>();
  initialId = input.required<number>();
  documents = input.required<DocumentInfo[]>();
  expired = output<void>();
  manage = output<number>();
  private api = inject(Api);
  private destroy = inject(DestroyRef);
  protected id = linkedSignal(() => this.initialId());
  protected job = computed(() => this.jobs().find(j => j.id === this.id()));
  protected detail = rxResource({
    params: () => this.id(),
    stream: ({ params }) => this.api.getJob(params),
  });
  protected fileUrl = fileUrl;
  protected expanded = signal(false);
  protected roster = computed(() => {
    const files = new Map(this.documents().map(file => [file.name, file]));
    return (this.detail.hasValue() ? this.detail.value().documents : []).map(name => {
      const info = person(files.get(name));
      const display = info?.name || name;
      return { name, display, avatar: initials(display), role: info?.role || (info ? name : '') };
    });
  });

  protected factors = Object.keys(defaults) as Factor[];
  protected labels = { skills: 'Skills', experience: 'Experience', education: 'Education' };
  protected defaults = defaults;
  protected weights = signal(defaults);
  protected applied = signal(defaults);
  protected total = computed(() => Object.values(this.weights()).reduce((a, b) => a + b, 0));
  protected valid = computed(() => !this.validation());
  protected validation = computed(() => {
    if (!Object.values(this.weights()).every(v => Number.isInteger(v) && v >= 0 && v <= 100)) {
      return 'Use whole numbers between 0 and 100.';
    }
    const delta = 100 - this.total();
    if (!delta) return '';
    return delta > 0 ? `Add ${delta}% to reach 100%.` : `Reduce the total by ${-delta}%.`;
  });
  protected ring = computed(() => {
    let offset = 0;
    const split = this.factors.filter(f => this.applied()[f] > 0).length > 1;
    return this.factors.map(f => {
      const amount = this.applied()[f];
      const segment = { factor: f, offset, length: split ? Math.max(0.5, amount - 1) : amount };
      offset += amount;
      return segment;
    });
  });
  protected busy = signal(false);
  protected error = signal('');
  private assessment = signal<MatchResult | null>(null);
  protected effective = computed(() => {
    const sample = this.assessment()?.candidates.find(c => !c.error);
    if (!sample) return null;
    const total = this.factors.reduce((sum, f) => sum + (sample.scores[f] == null ? 0 : this.applied()[f]), 0);
    return Object.fromEntries(this.factors.map(f => [f, sample.scores[f] == null ? null :
      total ? Math.round(1000 * this.applied()[f] / total) / 10 : 0])) as Record<Factor, number | null>;
  });
  protected result = computed(() => {
    const data = this.assessment();
    if (!data || data.job_id !== this.id()) return null;
    const weights = this.applied();
    const candidates = data.candidates.map(candidate => {
      const active = this.factors.filter(f => candidate.scores[f] != null);
      const total = active.reduce((sum, f) => sum + weights[f], 0);
      const points = active.reduce((sum, f) => sum + weights[f] * candidate.scores[f]!, 0);
      // Python round() resolves exact halves toward the nearest even integer.
      const raw = total ? points / total : 0;
      const lower = Math.floor(raw);
      const rounded = raw - lower === 0.5 ? lower + lower % 2 : Math.round(raw);
      const supported = candidate.criteria.some(c => weights[c.category] > 0 && c.status !== 'unknown');
      return { ...candidate, overall: total && supported ? rounded : null };
    });
    return { ...data, candidates };
  });

  protected changeJob(id: number) {
    this.id.set(id);
    this.expanded.set(false);
    this.assessment.set(null);
    this.error.set('');
  }

  protected edit(dialog: HTMLDialogElement) {
    this.weights.set(this.applied());
    dialog.showModal();
  }

  protected setWeight(key: Factor, value: number) {
    this.weights.update(old => ({ ...old, [key]: value }));
  }

  protected apply(dialog: HTMLDialogElement) {
    if (!this.valid()) return;
    this.applied.set(this.weights());
    dialog.close();
  }

  protected run() {
    if (this.busy() || !this.roster().length) return;
    this.error.set('');
    this.busy.set(true);
    this.api.matchJob(this.id(), this.applied()).pipe(
      takeUntilDestroyed(this.destroy),
      finalize(() => this.busy.set(false)),
    ).subscribe({
      next: data => { if (data.job_id === this.id()) this.assessment.set(data); },
      error: err => {
        if (err.status === 401) this.expired.emit();
        else this.error.set(errorMessage(err));
      },
    });
  }
}
