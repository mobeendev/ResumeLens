import { Component, computed, input, linkedSignal, signal } from '@angular/core';

import { fileUrl } from '../api';
import { initials, MatchIcon } from '../matching/match-icon';

type Category = 'skills' | 'experience' | 'education';
interface Criterion {
  category: Category;
  requirement: string;
  status: 'met' | 'partial' | 'unknown' | 'unmet';
  evidence: string;
  page: number | null;
  listed?: string;
}

interface Candidate {
  name: string;
  person: string;
  criteria: Criterion[];
  scores: Record<Category, number | null>;
  overall: number | null;
  summary: string;
  error: string | null;
}

export interface MatchResult {
  job_id: number;
  candidates: Candidate[];
}

@Component({
  selector: 'app-comparison',
  imports: [MatchIcon],
  templateUrl: './comparison.html',
  styleUrl: './comparison.css',
})
export class Comparison {
  result = input.required<MatchResult>();
  weights = input.required<Record<Category, number>>();
  effective = input.required<Record<Category, number | null> | null>();
  protected initials = initials;
  protected fileUrl = fileUrl;
  protected expanded = signal<Set<string>>(new Set());
  protected allOpen = computed(() => this.rows().length > 0 && this.rows().every(row => this.expanded().has(row.id)));
  protected hasReview = computed(() => this.candidates().some(c => !c.error && c.overall == null));
  protected openRows() {
    this.expanded.set(this.allOpen() ? new Set() : new Set(this.rows().map(row => row.id)));
  }

  protected toggleRow(id: string) {
    const updated = new Set(this.expanded());
    if (updated.has(id)) updated.delete(id);
    else updated.add(id);
    this.expanded.set(updated);
  }

  protected readonly categories: Category[] = ['skills', 'experience', 'education'];
  protected readonly labels = { met: 'Met', partial: 'Partial', unknown: 'Unverified', unmet: 'Unmet' };
  private readonly names = computed(() => this.result().candidates.map(c => c.name), {
    equal: (a, b) => a.length === b.length && a.every((name, i) => b[i] === name),
  });
  protected readonly selected = linkedSignal(() => new Set(this.names()));
  protected readonly candidates = computed(() => this.result().candidates.filter(c => this.selected().has(c.name)));
  protected readonly gaps = signal(false);

  // Match by requirement rather than position to keep missing assessments aligned.
  protected readonly rows = computed(() => {
    const candidates = this.candidates();
    return this.categories.flatMap(category => {
      const columns = candidates.map(c => new Map(c.criteria
        .filter(item => item.category === category)
        .map(item => [item.requirement, item])));
      const requirements = new Set(columns.flatMap(column => Array.from(column.keys())));
      return Array.from(requirements, requirement => ({
        id: category + '-' + requirement, category, requirement, cells: columns.map(column => column.get(requirement)),
      })).filter(row => !this.gaps() || row.cells.some(cell => cell?.status !== 'met'));
    });
  });

  protected toggle(name: string) {
    const next = new Set(this.selected());
    if (next.has(name)) next.delete(name);
    else next.add(name);
    this.selected.set(next);
  }

  protected clear() { this.selected.set(new Set<string>()); }

  protected all() {
    this.selected.set(new Set(this.result().candidates.map(c => c.name)));
  }

  // Highlight only the standalone list entry, even if "GitHub" precedes "Git".
  protected fragments(item: Criterion) {
    if (!item.listed) return [item.evidence];
    const name = item.listed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return item.evidence.split(new RegExp('(?<![\\w])(' + name + ')(?![\\w])'));
  }

  protected percent(score: number | null) {
    return score == null ? '—' : score + '%';
  }

  protected exportCsv() {
    const rows = [['Job ID', 'Candidate', 'File', 'Overall (%)', 'Skills (%)', 'Experience (%)',
      'Education (%)', 'Skills weight (%)', 'Experience weight (%)', 'Education weight (%)', 'Effective skills (%)', 'Effective experience (%)', 'Effective education (%)', 'Summary', 'Error', 'Category', 'Requirement', 'Status', 'Evidence', 'Page']];
    this.candidates().forEach((candidate, index) => {
      const base = [String(this.result().job_id), candidate.person, candidate.name,
        ...[candidate.overall, ...this.categories.map(k => candidate.scores[k])].map(s => String(s ?? '')),
        ...this.categories.map(k => String(this.weights()[k])),
        ...this.categories.map(k => String(this.effective()?.[k] ?? '')), candidate.summary, candidate.error ?? ''];
      for (const row of this.rows()) {
        const item = row.cells[index];
        rows.push([...base, row.category, row.requirement, item ? this.labels[item.status] : 'Unavailable',
          item?.evidence ?? '', String(item?.page ?? '')]);
      }
      if (!this.rows().length) rows.push([...base, '', '', '', '', '']);
    });
    // Résumé text is untrusted. Prevent spreadsheet apps from interpreting formulas.
    const quote = (value: string) => {
      const text = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
      return '"' + text.replaceAll('"', '""') + '"';
    };
    const csv = rows.map(row => row.map(v => quote(v ?? '')).join(',')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
    a.download = 'comparison-job-' + this.result().job_id + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
}
