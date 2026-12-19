import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { person } from '../api';
import { initials, MatchIcon } from '../matching/match-icon';
import type { DocumentInfo, Job } from '../models';
import { Workspace } from './workspace';

@Component({
  selector: 'app-dashboard',
  imports: [MatchIcon, RouterLink],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class Dashboard {
  readonly candidates = input.required<DocumentInfo[]>();
  readonly jobs = input.required<Job[]>();
  readonly documents = input.required<DocumentInfo[]>();
  readonly shortlist = input.required<string[]>();
  readonly star = output<string>();
  private workspace = inject(Workspace);
  protected stats = computed(() => [
    { label: 'Candidates', value: this.candidates().length, icon: 'people', page: 'candidates' },
    { label: 'Jobs', value: this.jobs().length, icon: 'jobs', page: 'jobs' },
    { label: 'Shortlisted', value: this.shortlist().length, icon: 'star', page: 'shortlisted' },
    { label: 'Documents', value: this.documents().length, icon: 'file', page: 'documents' },
  ] as const);
  protected counts = computed(() => {
    const totals = new Map<number, number>();
    for (const doc of this.candidates()) {
      for (const job of doc.jobs) totals.set(job.id, (totals.get(job.id) ?? 0) + 1);
    }
    return this.jobs().map(job => ({ ...job, count: totals.get(job.id) ?? 0 }))
      .sort((a, b) => b.count - a.count).slice(0, 5);
  });
  protected linked = computed(() => this.documents().filter(doc => doc.jobs.length).length);
  protected percent = computed(() => this.documents().length ? Math.round(100 * this.linked() / this.documents().length) : 0);
  protected latest = computed(() => [...this.candidates()].sort((a, b) => (b.id ?? 0) - (a.id ?? 0))
    .slice(0, this.workspace.rowCount()).map(doc => {
      const info = person(doc);
      const name = info?.name ?? doc.name;
      return { ...doc, name, file: doc.name, role: info?.role, initials: initials(name) };
    }));
}
