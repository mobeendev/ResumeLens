import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';

import { marked } from 'marked';

import { Api, errorMessage, person } from '../api';
import { Debug, DocumentInfo, Exchange, Source, Stats } from '../models';
import { Why } from '../why/why';

interface Turn {
  id: number;
  question: string;
  documents: string[]; // what was ticked when it was asked, so Retry asks the same thing
  job: number | null; // the job picked when it was asked (null: all documents)
  sources?: Source[];
  answer?: string; // grows while the answer streams in
  html?: string; // the answer's Markdown (tables, lists, bold) as HTML
  written?: boolean; // the model finished writing: the source chips can show
  debug?: Debug; // what the search did: the "Why this answer" panel
  followups?: string[]; // suggested next questions
  stats?: Stats; // time, tokens and cost
  done?: boolean; // the whole reply arrived: it can be sent as history
  error?: string;
  files?: DocumentInfo[]; // what the question could read (all documents, a job's résumés or the ticked ones), once the sources arrive
  others?: number; // asked again about the files an earlier answer didn't read: how many
}

const DOCUMENT_STARTERS = [
  'Summarize the key points in these documents.',
  'What skills appear across the résumés?',
  'Compare the work histories in a table.',
  'Which certifications are mentioned?',
];

const JOB_STARTERS = [
  'Which requirements are supported by each résumé?',
  'Compare skills and experience in a table.',
  'Which qualifications need verification?',
  'Suggest interview questions based on the job description.',
];

@Component({
  imports: [Why],
  selector: 'app-chat',
  styleUrl: './chat.css',
  templateUrl: './chat.html',
})
export class Chat {
  protected api = inject(Api);
  private log = viewChild.required<ElementRef<HTMLElement>>('log');

  protected turns = signal<Turn[]>([]);
  protected text = signal('');
  protected thinking = signal(false);
  protected documentStarters = DOCUMENT_STARTERS;
  protected jobStarters = JOB_STARTERS;
  private turnId = 0;

  constructor() {
    // The chat starts empty (also when coming back from /admin): drop the marks of older answers.
    this.api.lastSources.set({});
  }

  send(event: Event) {
    event.preventDefault();
    const question = this.text().trim();
    if (!question || this.thinking()) return; // keep the typed question while an answer streams
    this.text.set('');
    // A question about another job starts a new chat: the earlier answers were about other people.
    const last = this.turns().at(-1);
    if (last && last.job !== this.api.job()) this.newChat();
    this.ask(question, this.api.selected(), this.api.job());
  }

  /**
   * A suggested question searches the same documents and job as the answer it came from, not
   * what is picked now: the suggestion was written from those sources.
   */
  askFollowup(question: string, turn: Turn) {
    this.ask(question, turn.documents, turn.job);
  }

  /** A starter question: asked about what is picked now, like a typed one. */
  askStarter(question: string) {
    this.ask(question, this.api.selected(), this.api.job());
  }

  /** Asks the turn's question again about the files its answer didn't read. */
  askOthers(turn: Turn) {
    const names = this.unread(turn).map((file) => file.name);
    this.ask(turn.question, names, turn.job, names.length);
  }

  private ask(question: string, documents: string[], job: number | null, others?: number) {
    if (this.thinking()) return;
    this.turns.update((turns) => [...turns, { id: ++this.turnId, question, documents, job, others }]);
    this.run(this.turns().length - 1);
  }

  retry(index: number) {
    this.update(index, { error: undefined });
    this.run(index);
  }

  /** Starts over: the next question is sent without history. */
  newChat() {
    this.turns.set([]);
    this.api.lastSources.set({});
    this.api.preview.set(null);
  }

  private async run(index: number) {
    const turn = this.turns()[index];
    // Finished exchanges before this one. The backend keeps only the last few.
    const history: Exchange[] = this.turns()
      .slice(0, index)
      .filter((earlier) => earlier.done)
      .map((earlier) => ({ question: earlier.question, answer: earlier.answer! }));

    this.thinking.set(true);
    this.api.searching.set(turn.documents); // the sidebar animates these until the sources arrive
    this.api.lastSources.set({});
    this.scrollDown();

    let answer = '';
    try {
      for await (const event of this.api.ask(turn.question, turn.documents, history, turn.job)) {
        if ('sources' in event) {
          this.update(index, { sources: event.sources });
          this.api.searching.set(null);
          this.api.lastSources.set(sourcesByFile(event.sources));
          this.loadFiles(turn);
        } else if ('debug' in event) {
          this.update(index, { debug: event.debug });
        } else if ('text' in event) {
          answer += event.text;
          this.update(index, { answer, html: toHtml(answer) });
          this.scrollDown();
        } else if ('followups' in event) {
          this.update(index, { written: true, followups: event.followups });
          this.scrollDown();
        } else if ('stats' in event) {
          this.update(index, { written: true, stats: event.stats });
        } else {
          throw { status: 500, error: { detail: event.error } };
        }
      }
      this.update(index, { written: true, done: true });
    } catch (error) {
      this.update(index, { answer: undefined, html: undefined, error: errorMessage(error) });
      this.api.lastSources.set({}); // the sidebar shouldn't mark sources of a failed answer
    } finally {
      this.thinking.set(false);
      this.api.searching.set(null);
      this.scrollDown();
    }
  }

  /** Fetches the files the turn could read, for people's names and the "not read" note. */
  private loadFiles(turn: Turn) {
    this.api.getDocuments(turn.job).subscribe({
      next: (list) => {
        const files = turn.documents.length ? list.filter((file) => turn.documents.includes(file.name)) : list;
        this.turns.update((turns) => turns.map((t) => (t.id === turn.id ? { ...t, files } : t)));
      },
      error: () => {}, // only the names and the note need it: the answer stands without them
    });
  }

  /**
   * The files a job's or ticked files' answer didn't read. An answer reads only the most
   * relevant few (TOP_K in the backend), so with more résumés than that some are left out.
   * Not for "all documents": there, files unrelated to the question are rightly left out.
   */
  protected unread(turn: Turn): DocumentInfo[] {
    if (!turn.files || !turn.sources?.length || (turn.job === null && !turn.documents.length)) return [];
    const read = new Set(turn.sources.map((source) => source.name));
    return turn.files.filter((file) => !read.has(file.name));
  }

  /** A file as the chat shows it: the person for a résumé, else the file name. */
  protected label(turn: Turn, name: string) {
    return person(turn.files?.find((file) => file.name === name))?.name ?? name;
  }

  protected noun(turn: Turn) {
    return turn.job === null ? 'documents' : 'résumés';
  }

  /** What the waiting animation says is being searched. */
  protected scope(turn: Turn) {
    const count = turn.documents.length;
    if (!count) return turn.job === null ? 'your documents' : "this job's résumés";
    return count === 1 ? turn.documents[0] : `${count} ticked documents`;
  }

  private update(index: number, changes: Partial<Turn>) {
    this.turns.update((turns) => turns.map((turn, i) => (i === index ? { ...turn, ...changes } : turn)));
  }

  private scrollDown() {
    requestAnimationFrame(() => {
      const log = this.log().nativeElement;
      log.scrollTop = log.scrollHeight;
    });
  }
}

/**
 * Renders the model's Markdown and highlights its [1], [2] ... citations.
 * Angular's sanitizer cleans the result when it is bound with [innerHTML].
 */
function toHtml(answer: string) {
  const html = marked.parse(answer, { async: false });
  return html.replace(/\[(\d+)\]/g, '<mark>[$1]</mark>');
}

/** { "report.pdf": [1, 3], … }: which source numbers came from each file. */
function sourcesByFile(sources: Source[]) {
  const byFile: Record<string, number[]> = {};
  for (const source of sources) {
    (byFile[source.name] ??= []).push(source.number);
  }
  return byFile;
}
