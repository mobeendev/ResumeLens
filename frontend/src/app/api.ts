import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { inject, Service, signal } from '@angular/core';

import { AskEvent, DocumentInfo, DocumentTypes, Exchange, Source } from './models';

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

  upload(file: File) {
    const form = new FormData();
    form.append('file', file); // the key must match `file: UploadFile` in main.py
    return this.http.post<{ name: string; chunks: number }>('/api/upload', form);
  }

  getDocuments() {
    return this.http.get<DocumentInfo[]>('/api/documents');
  }

  getTypes() {
    return this.http.get<DocumentTypes>('/api/types');
  }

  setType(name: string, type: string, subtype: string | null) {
    return this.http.put('/api/documents/type', { name, type, subtype });
  }

  deleteDocument(name: string) {
    return this.http.delete('/api/documents', { params: { name } });
  }

  /**
   * Streams an answer: yields the sources, then the answer piece by piece (or an error).
   * Uses fetch, not HttpClient, to read the reply while it arrives. A failed request throws
   * an object shaped like HttpErrorResponse ({ status, error }), so errorMessage() handles both.
   */
  async *ask(question: string, documents: string[], history: Exchange[]): AsyncGenerator<AskEvent> {
    let response: Response;
    try {
      response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, documents, history }),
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
