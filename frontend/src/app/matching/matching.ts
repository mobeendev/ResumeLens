import { Component, computed, effect, inject, input, linkedSignal, output, signal } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { Api, fileUrl, person } from '../api';
import { Comparison } from '../comparison/comparison';
import { DocumentInfo, Job } from '../models';
import { initials, MatchIcon } from './match-icon';
import { defaults, MatchSession } from './match-session';

export { MatchSession } from './match-session';

type Factor = keyof typeof defaults;

@Component({
  selector: 'app-matching',
  imports: [Comparison, MatchIcon],
  templateUrl: './matching.html',
  styleUrl: './matching.css',
})
export class Matching {
  mode = input<'matching' | 'compare'>('matching');
  jobChange = output<number>();
  viewComparison = output<number>();
  jobs = input.required<Job[]>();
  initialId = input.required<number>();
  documents = input.required<DocumentInfo[]>();
  expired = output<void>();
  manage = output<number>();
  private api = inject(Api);
  private session = inject(MatchSession);
  protected id = linkedSignal(() => this.initialId());
  protected job = computed(() => this.jobs().find(j => j.id === this.id()));
  protected detail = rxResource({
    params: () => this.id(),
    stream: ({ params }) => this.api.getJob(params),
  });
  protected fileUrl = fileUrl;
  protected expanded = linkedSignal({ source: this.id, computation: () => false });
  protected description = computed(() => this.detail.hasValue() ? this.detail.value().description.trim() : '');
  protected ready = computed(() => !this.busy() && !!this.roster().length && !!this.description());
  protected roster = computed(() => {
    const files = new Map(this.documents().map(file => [file.name, file]));
    const scores = new Map(this.result()?.candidates.map(c => [c.name, c]));
    return (this.detail.hasValue() ? this.detail.value().documents : []).map(name => {
      const info = person(files.get(name));
      const display = info?.name || name;
      return { name, display, avatar: initials(display), role: info?.role, score: scores.get(name) };
    });
  });

  protected factors = Object.keys(defaults) as Factor[];
  protected labels = { skills: 'Skills', experience: 'Experience', education: 'Education' };
  protected defaults = defaults;
  protected weights = signal(defaults);
  private current = computed(() => this.detail.hasValue() ? this.session.get(this.detail.value()) : undefined);
  protected applied = computed(() => this.current()?.weights ?? defaults);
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
  protected busy = computed(() => !!this.current()?.busy);
  protected error = computed(() => this.current()?.error);
  private assessment = computed(() => this.current()?.data);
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

  constructor() {
    effect(() => {
      if (this.current()?.expired) this.expired.emit();
    });
  }

  protected changeJob(id: number) {
    this.id.set(id);
    this.jobChange.emit(id);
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
    if (this.detail.hasValue()) this.session.setWeights(this.detail.value(), this.weights());
    dialog.close();
  }

  protected run() {
    if (this.ready() && this.detail.hasValue()) this.session.run(this.detail.value());
  }
}
