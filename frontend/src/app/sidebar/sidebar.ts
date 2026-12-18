import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Api, detailsTitle, documentSummary, errorMessage, person } from '../api';
import { DocumentInfo, DocumentTypes, Job, JobDetail } from '../models';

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
  imports: [RouterLink],
  selector: 'app-sidebar',
  styleUrl: './sidebar.css',
  templateUrl: './sidebar.html',
})
export class Sidebar {
  protected api = inject(Api);

  protected documents = signal<DocumentInfo[]>([]);
  protected types = signal<DocumentTypes>({});
  protected jobs = signal<Job[]>([]);
  protected job = signal<JobDetail | null>(null); // the picked job, with its description
  protected error = signal('');
  protected expanded = signal(false);
  protected filter = signal('');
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
    this.api.getTypes().subscribe({
      next: (types) => this.types.set(types),
      error: (error) => this.error.set(errorMessage(error)),
    });
    this.api.getJobs().subscribe({
      next: (jobs) => {
        this.jobs.set(jobs);
        // The job picked before leaving the page, unless it has since been deleted
        if (!jobs.some((job) => job.id === this.api.job())) this.api.job.set(null);
        this.load();
      },
      error: (error) => this.error.set(errorMessage(error)),
    });
  }

  /** Lists the picked job's résumés (every document when no job is picked) and its description. */
  load() {
    const id = this.api.job();
    this.job.set(null);
    this.filter.set('');
    this.documents.set([]);
    this.api.getDocuments(id).subscribe({
      next: (documents) => { if (this.api.job() === id) this.documents.set(documents); },
      error: (error) => this.error.set(errorMessage(error)),
    });
    if (id !== null) {
      this.api.getJob(id).subscribe({
        next: (job) => { if (this.api.job() === id) this.job.set(job); },
        error: (error) => this.error.set(errorMessage(error)),
      });
    }
  }

  /** The picker's (change). It only changes what is shown and searched, so arrow keys may fire it. */
  pickJob(value: string) {
    this.api.job.set(value ? Number(value) : null);
    this.api.selected.set([]); // ticks were for the other job's files
    this.error.set('');
    this.load();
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
