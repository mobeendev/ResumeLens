import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Service, signal } from '@angular/core';

import { AskResponse } from './models';

@Service()
export class Api {
  private http = inject(HttpClient);

  /** File names ticked in the sidebar. Empty means "search every document". */
  readonly selected = signal<string[]>([]);

  /** While a question is being answered: the file names it searches ([] = every document). null when idle. */
  readonly searching = signal<string[] | null>(null);

  /** The latest answer's sources: file name → its source numbers, marked in the sidebar. */
  readonly lastSources = signal<Record<string, number[]>>({});

  upload(file: File) {
    const form = new FormData();
    form.append('file', file); // the key must match `file: UploadFile` in main.py
    return this.http.post<{ name: string; chunks: number }>('/api/upload', form);
  }

  getDocuments() {
    return this.http.get<string[]>('/api/documents');
  }

  deleteDocument(name: string) {
    return this.http.delete('/api/documents', { params: { name } });
  }

  ask(question: string, documents: string[]) {
    return this.http.post<AskResponse>('/api/ask', { question, documents });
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
