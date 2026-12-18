import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Service, signal } from '@angular/core';

import type { MatchResult } from './comparison/comparison';
import { AskEvent, Category, DocumentInfo, DocumentTypes, Exchange, Job, JobDetail, Source } from './models';

@Service()
export class Api {
  private http = inject(HttpClient);

  /** File names ticked in the sidebar. Empty means "search every document". */
  readonly selected = signal<string[]>([]);

  /** While a question is being answered: the file names it searches ([] = every document). null when idle. */
  readonly searching = signal<string[] | null>(null);

  /** The latest answer's sources: file name → its source numbers, marked in the sidebar. */
  readonly lastSources = signal<Record<string, number[]>>({});

  /** The source open in the preview pane, or null when it's closed. */
  readonly preview = signal<Source | null>(null);

  /** The job picked on the main page: questions search only its résumés. null = every document. */
  readonly job = signal<number | null>(null);

  /**
   * The admin password, sent as X-Admin-Password with every change. Kept in sessionStorage, so
   * it survives a reload but is forgotten when the tab closes.
   */
  readonly adminPassword = signal(sessionStorage.getItem('adminPassword') ?? '');

  setAdminPassword(password: string) {
    this.adminPassword.set(password);
    if (password) sessionStorage.setItem('adminPassword', password);
    else sessionStorage.removeItem('adminPassword');
  }

  private admin(password = this.adminPassword()) {
    return { headers: { 'X-Admin-Password': password } };
  }

  // Reading: anyone

  getDocuments(job: number | null = null) {
    return this.http.get<DocumentInfo[]>('/api/documents', job === null ? {} : { params: { job } });
  }

  getTypes() {
    return this.http.get<DocumentTypes>('/api/types');
  }

  getCategories() {
    return this.http.get<Category[]>('/api/categories');
  }

  getJobs() {
    return this.http.get<Job[]>('/api/jobs');
  }

  getJob(id: number) {
    return this.http.get<JobDetail>(`/api/jobs/${id}`);
  }

  // Changes: the admin page, with the admin password (a wrong one gets 401)

  matchJob(id: number, weights: Record<'skills' | 'experience' | 'education', number>) {
    return this.http.post<MatchResult>(`/api/admin/jobs/${id}/match`, { weights }, this.admin());
  }

  checkAdmin(password: string) {
    return this.http.get('/api/admin/check', this.admin(password));
  }

  /** Uploads a file; with a job, also links it to that job. */
  upload(file: File, job: number | null = null) {
    const form = new FormData();
    form.append('file', file); // the key must match `file: UploadFile` in main.py
    if (job !== null) form.append('job', String(job));
    return this.http.post<{ name: string; chunks: number; type: string | null }>('/api/upload', form, this.admin());
  }

  setType(name: string, type: string, subtype: string | null) {
    return this.http.put('/api/documents/type', { name, type, subtype }, this.admin());
  }

  deleteDocument(name: string) {
    return this.http.delete('/api/documents', { params: { name }, ...this.admin() });
  }

  addCategory(name: string) {
    return this.http.post<Category>('/api/categories', { name }, this.admin());
  }

  renameCategory(id: number, name: string) {
    return this.http.put(`/api/categories/${id}`, { name }, this.admin());
  }

  deleteCategory(id: number) {
    return this.http.delete(`/api/categories/${id}`, this.admin());
  }

  addJob(category_id: number, title: string, description: string) {
    return this.http.post<JobDetail>('/api/jobs', { category_id, title, description }, this.admin());
  }

  updateJob(id: number, category_id: number, title: string, description: string) {
    return this.http.put<JobDetail>(`/api/jobs/${id}`, { category_id, title, description }, this.admin());
  }

  deleteJob(id: number) {
    return this.http.delete(`/api/jobs/${id}`, this.admin());
  }

  /** Makes these résumés the job's linked ones. */
  setJobDocuments(id: number, names: string[]) {
    return this.http.put<JobDetail>(`/api/jobs/${id}/documents`, { names }, this.admin());
  }

  /**
   * Streams an answer: yields the sources, then the answer piece by piece (or an error).
   * Uses fetch, not HttpClient, to read the reply while it arrives. A failed request throws
   * an object shaped like HttpErrorResponse ({ status, error }), so errorMessage() handles both.
   */
  async *ask(question: string, documents: string[], history: Exchange[], job: number | null, signal?: AbortSignal): AsyncGenerator<AskEvent> {
    let response: Response;
    try {
      response = await fetch('/api/ask', {
        signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, documents, history, job }),
      });
    } catch {
      throw { status: 0 };
    }
    if (!response.ok) {
      throw { status: response.status, error: await response.json().catch(() => null) };
    }

    // One JSON object per line. A read can end mid-line, so the unfinished part waits for the next one.
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (buffer + value).split('\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        if (line) yield JSON.parse(line);
      }
    }
  }
}

/** The text to show for a failed call: FastAPI's message for a 400, otherwise a hint. */
export function errorMessage(error: unknown): string {
  const response = error as HttpErrorResponse;
  if (typeof response?.error?.detail === 'string') {
    return response.error.detail;
  }
  if (response?.status === 0 || response?.status === 502 || response?.status === 504) {
    return "Can't reach the server. Check that the backend is running on port 8000.";
  }
  return 'The server hit an error. The backend terminal shows the details.';
}

/** What the model copied from a file, on one line: "Sohaib Farooq, Senior Officer", or "looks like: Recipe". */
export function documentSummary(document: DocumentInfo) {
  const parts = Object.values(document.details);
  if (document.suggested) parts.unshift(`looks like: ${document.suggested}`);
  return parts.join(', ');
}

/** The same, with each detail's name, for a tooltip. */
export function detailsTitle(document: DocumentInfo) {
  return Object.entries(document.details)
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n');
}

/**
 * A résumé's person and role, for showing people instead of file names ("Sohaib Farooq",
 * "Senior Officer"), or null for a file with no person. A name the résumé wrote in capitals
 * ("ABDUL MOBEEN") is shown in title case.
 */
export function person(document: DocumentInfo | undefined): { name: string; role: string } | null {
  const name = document?.details['person']?.trim();
  if (!name) return null;
  const shown = name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, (c) => c.toUpperCase()) : name;
  return { name: shown, role: document!.details['current job']?.trim() ?? '' };
}


export function fileUrl(name: string) {
  return '/api/documents/file?name=' + encodeURIComponent(name);
}
