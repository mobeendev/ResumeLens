import { Component, computed, inject, input, linkedSignal, output } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { Api, fileUrl, person } from '../../api';
import { initials, MatchIcon } from '../../matching/match-icon';
import { DocumentInfo, Job } from '../../models';

/** Keep the admin directory and its counts consistent with the chat sidebar. */
export function isCandidate(doc: DocumentInfo) {
  return doc.type === 'Resume' || !!person(doc);
}

@Component({
  selector: 'app-candidates',
  imports: [RouterLink, MatchIcon],
  templateUrl: './candidates.html',
  styleUrl: './candidates.css',
})
export class Candidates {
  readonly documents = input.required<DocumentInfo[]>();
  readonly jobs = input.required<Job[]>();
  readonly shortlist = input.required<string[]>();
  readonly shortlistOnly = input(false);
  readonly candidateId = input<string | null>(null);
  readonly loading = input(false);
  readonly star = output<string>();

  private api = inject(Api);
  private router = inject(Router);
  protected fileUrl = fileUrl;
  protected starred = computed(() => new Set(this.shortlist()));

  // Keep profiles distinct even if two candidates have the same name.
  private candidates = computed(() => this.documents().filter(isCandidate).map(doc => {
    const who = person(doc);
    return {
      id: String(doc.id ?? doc.name),
      file: doc.name,
      name: who?.name ?? doc.name,
      initials: who ? initials(who.name) : '',
      role: who?.role || doc.details['current job']?.trim(),
      jobs: doc.jobs,
    };
  }).sort((a, b) => a.name.localeCompare(b.name) || a.file.localeCompare(b.file)));

  protected profile = computed(() => this.candidates().find(row => row.id === this.candidateId()));
  protected directory = computed(() => this.shortlistOnly()
    ? this.candidates().filter(row => this.starred().has(row.file))
    : this.candidates());
  protected query = linkedSignal({ source: this.shortlistOnly, computation: () => '' });
  protected jobFilter = linkedSignal({ source: this.shortlistOnly, computation: () => '' });
  protected visible = computed(() => {
    const job = this.jobFilter();
    const terms = this.query().trim().toLowerCase().split(/\s+/).filter(Boolean);
    return this.directory().filter(row => {
      if (job === 'unlinked' && row.jobs.length) return false;
      if (job && job !== 'unlinked' && !row.jobs.some(j => j.id === Number(job))) return false;
      if (!terms.length) return true;
      const text = [row.name, row.role, row.file, ...row.jobs.map(j => j.title)].join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    });
  });

  protected resetFilters() {
    this.query.set('');
    this.jobFilter.set('');
  }

  protected ask(file: string) {
    this.api.job.set(null);
    this.api.selected.set([file]);
    this.router.navigateByUrl('/');
  }
}
