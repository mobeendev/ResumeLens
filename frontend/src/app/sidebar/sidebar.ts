import { Component, DestroyRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { forkJoin, of, Subscription } from 'rxjs';

import { Api, detailsTitle, documentSummary, errorMessage, person } from '../api';
import { initials, MatchIcon } from '../matching/match-icon';
import { DocumentInfo, DocumentTypes, Job, JobDetail } from '../models';

/** Only suggest the backend's all-skills lookup for an explicit, unambiguous list. */
function skillPrompt(description: string): string | null {
  const list = description.match(
    /\b(?:(?:experience (?:with|in|using)|knowledge of|proficiency (?:with|in))\b|(?:skills|technologies|tools)\s*:)\s*([^\n;]+?)(?:\.(?=\s|$)|,\s*plus\b|\s+(?:is|are) (?:required|essential|preferred)\b|[;\n]|$)/i,
  )?.[1];
  if (!list || /\b(?:or|not|except|without|but|years?|months?|more|best|who|which|how|why|with|in|than|using|for)\b/i.test(list)) {
    return null;
  }
  const terms = list.trim().split(/\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+/i);
  if (terms.length < 2 || terms.length > 10 || new Set(terms.map(term => term.toLowerCase())).size !== terms.length ||
      terms.some(term => !/^[\p{L}\p{N}_.+#/-]+(?: [\p{L}\p{N}_.+#/-]+){0,2}$/u.test(term))) {
    return null;
  }
  return `Who mentions ${terms.slice(0, -1).join(', ')} and ${terms.at(-1)}?`;
}

/** A row of the list: the file, and its place in the whole list (staggers the search sweep). */
interface Row {
  document: DocumentInfo;
  row: number;
}

/** A type's files, split by subtype (subtype null: files with no subtype, listed first). */
interface Group {
  label: string; // the type, or "Not classified"
  names: string[];
  subgroups: { subtype: string | null; names: string[]; rows: Row[] }[];
}

/**
 * The main page's left column: pick a job, read its description, tick résumés to narrow the
 * search. Uploading, deleting and changing types are on the admin page.
 */
@Component({
  imports: [RouterLink, MatchIcon],
  selector: 'app-sidebar',
  styleUrl: './sidebar.css',
  templateUrl: './sidebar.html',
  host: { role: 'complementary', 'aria-label': 'Search scope and quick questions' },
})
export class Sidebar {
  readonly busy = input(false);
  readonly ask = output<string>();
  readonly jobChanged = output<void>();
  readonly documents = signal<DocumentInfo[]>([]);
  readonly job = signal<JobDetail | null>(null);
  readonly loading = signal(true);
  readonly scopeTitle = computed(() => this.jobs().find(job => job.id === this.api.job())?.title ?? 'All documents');
  readonly skillQuestion = computed(() => skillPrompt(this.job()?.description ?? ''));

  protected api = inject(Api);
  private destroyRef = inject(DestroyRef);
  private request?: Subscription;

  protected types = signal<DocumentTypes>({});
  protected jobs = signal<Job[]>([]);
  protected error = signal('');
  protected expanded = signal(false);
  protected filter = signal('');
  protected initials = initials;
  protected duplicateNames = computed(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const doc of this.documents()) {
      const name = person(doc)?.name;
      if (!name) continue;
      if (seen.has(name)) duplicates.add(name);
      seen.add(name);
    }
    return duplicates;
  });
  protected heading = computed(() => {
    const docs = this.documents();
    const resumesOnly = docs.length > 0 && docs.every(doc => doc.type === 'Resume' || person(doc));
    return this.api.job() !== null || resumesOnly ? 'Candidates' : 'Documents';
  });
  protected quickQuestions = computed(() => {
    const role = this.api.job() !== null;
    const single = (this.api.selected().length || this.documents().length) === 1;
    return [
      {
        label: single ? 'Skill evidence' : 'Skill comparison',
        icon: 'compare',
        question: this.skillQuestion() ?? (single
          ? 'Which skills does this résumé mention? Cite the supporting passages.'
          : 'Compare the skills documented in each résumé in a table with citations.'),
      },
      {
        label: 'What needs checking?',
        icon: 'help',
        question: role
          ? 'Which job requirements need further verification for each candidate?'
          : 'Which claims in these documents need further verification?',
      },
      {
        label: 'Interview questions',
        icon: 'questions',
        question: role
          ? 'Suggest interview questions for each candidate based on the job description and résumé evidence.'
          : 'Suggest interview questions for each candidate based on the résumé evidence.',
      },
    ] as const;
  });
  protected visible = computed(() => {
    const query = this.filter().trim().toLowerCase();
    if (!query) return this.documents();
    return this.documents().filter(doc =>
      [doc.name, doc.type, doc.subtype, ...Object.values(doc.details)].join(' ').toLowerCase().includes(query),
    );
  });

  /** The jobs under their category names, for the picker's groups. */
  protected categories = computed(() => {
    const byCategory = new Map<string, Job[]>();
    for (const job of this.jobs()) {
      byCategory.set(job.category, [...(byCategory.get(job.category) ?? []), job]);
    }
    return [...byCategory].map(([name, jobs]) => ({ name, jobs }));
  });

  /**
   * The files grouped by type, in the backend's order, then by subtype. Files with no type,
   * or a type or subtype that has since been removed from the list, go under "Not classified"
   * or straight under their type.
   */
  protected groups = computed<Group[]>(() => {
    const types = this.types();
    const typeOf = (d: DocumentInfo) => (d.type && d.type in types ? d.type : null);
    const subtypeOf = (d: DocumentInfo) => (d.subtype && types[d.type!]?.includes(d.subtype) ? d.subtype : null);
    let row = 0;
    return [...Object.keys(types), null].flatMap((type) => {
      const inType = this.visible().filter((d) => typeOf(d) === type);
      if (!inType.length) return [];
      const subgroups = [null, ...(type ? types[type] : [])].flatMap((subtype) => {
        const documents = inType.filter((d) => subtypeOf(d) === subtype);
        if (!documents.length) return [];
        const rows = documents.map((document) => ({ document, row: row++ }));
        return [{ subtype, names: documents.map((d) => d.name), rows }];
      });
      return [{ label: type ?? 'Not classified', names: inType.map((d) => d.name), subgroups }];
    });
  });

  constructor() {
    this.reload();
  }

  protected reload() {
    this.error.set('');
    this.loading.set(true);
    forkJoin({ types: this.api.getTypes(), jobs: this.api.getJobs() })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ types, jobs }) => {
          this.types.set(types);
          this.jobs.set(jobs);
          // The selected job may have been deleted in Admin.
          if (this.api.job() !== null && !jobs.some(job => job.id === this.api.job())) {
            this.api.job.set(null);
            this.api.selected.set([]);
            this.jobChanged.emit();
          }
          this.load();
        },
        error: error => this.failed(error),
      });
  }

  private failed(error: unknown) {
    this.loading.set(false);
    this.error.set(errorMessage(error));
  }

  /** Lists the picked job's résumés (every document when no job is picked) and its description. */
  private load() {
    this.request?.unsubscribe();
    const id = this.api.job();
    this.loading.set(true);
    this.job.set(null);
    this.filter.set('');
    this.documents.set([]);
    this.request = forkJoin({
      documents: this.api.getDocuments(id),
      job: id === null ? of(null) : this.api.getJob(id),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ documents, job }) => {
        this.job.set(job);
        this.documents.set(documents);
        // A selected résumé may have been unlinked or deleted while visiting Admin.
        const available = new Set(documents.map(doc => doc.name));
        this.api.selected.update(names => names.filter(name => available.has(name)));
        this.loading.set(false);
      },
      error: error => this.failed(error),
    });
  }

  pickJob(value: string) {
    const id = value ? Number(value) : null;
    if (this.busy() || id === this.api.job()) return;
    this.api.job.set(id);
    this.api.selected.set([]); // ticks were for the other job's files
    this.error.set('');
    this.jobChanged.emit();
    this.load();
  }

  protected askQuick(question: string) {
    this.expanded.set(false);
    this.ask.emit(question);
  }

  /** What the model copied from the file, for the line under its name. */
  protected summary = documentSummary;
  protected detailsTitle = detailsTitle;
  protected person = person;

  /** A group's checkbox: ticked when all its files are, half-ticked when some are. */
  allTicked(names: string[]) {
    return names.every((name) => this.isSelected(name));
  }

  someTicked(names: string[]) {
    return names.some((name) => this.isSelected(name)) && !this.allTicked(names);
  }

  /** Ticks every file of a group, or unticks them all when they already are. */
  tickAll(names: string[]) {
    const untick = this.allTicked(names);
    this.api.selected.update((selected) =>
      untick ? selected.filter((n) => !names.includes(n)) : [...new Set([...selected, ...names])],
    );
  }

  /** True while a question is searching this file (all files when none are ticked). */
  isSearched(name: string) {
    const searching = this.api.searching();
    return searching !== null && (searching.length === 0 || searching.includes(name));
  }

  /** True while a question is searching other, ticked files but not this one. */
  isSkipped(name: string) {
    return this.api.searching() !== null && !this.isSearched(name);
  }

  /** The last answer's source numbers that came from this file. */
  sourceNumbers(name: string) {
    return this.api.lastSources()[name] ?? [];
  }

  isSelected(name: string) {
    return this.api.selected().includes(name);
  }

  toggle(name: string) {
    this.api.selected.update((names) =>
      names.includes(name) ? names.filter((n) => n !== name) : [...names, name],
    );
  }
}
