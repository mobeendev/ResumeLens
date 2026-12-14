import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';

import { marked } from 'marked';

import { Api, errorMessage } from '../api';
import { Debug, Exchange, Source, Stats } from '../models';
import { Why } from '../why/why';

interface Turn {
  question: string;
  documents: string[]; // what was ticked when it was asked, so Retry asks the same thing
  sources?: Source[];
  answer?: string; // grows while the answer streams in
  html?: string; // the answer's Markdown (tables, lists, bold) as HTML
  written?: boolean; // the model finished writing: the source chips can show
  debug?: Debug; // what the search did: the "Why this answer" panel
  followups?: string[]; // suggested next questions
  stats?: Stats; // time, tokens and cost
  done?: boolean; // the whole reply arrived: it can be sent as history
  error?: string;
}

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

  send(event: Event) {
    event.preventDefault();
    const question = this.text().trim();
    if (!question || this.thinking()) return; // keep the typed question while an answer streams
    this.text.set('');
    this.ask(question, this.api.selected());
  }

  /**
   * A suggested question searches the same documents as the answer it came from, not what is
   * ticked now: the suggestion was written from those sources.
   */
  askFollowup(question: string, turn: Turn) {
    this.ask(question, turn.documents);
  }

  private ask(question: string, documents: string[]) {
    if (this.thinking()) return;
    this.turns.update((turns) => [...turns, { question, documents }]);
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
      for await (const event of this.api.ask(turn.question, turn.documents, history)) {
        if ('sources' in event) {
          this.update(index, { sources: event.sources });
          this.api.searching.set(null);
          this.api.lastSources.set(sourcesByFile(event.sources));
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

  /** What the waiting animation says is being searched. */
  protected scope(turn: Turn) {
    const count = turn.documents.length;
    if (!count) return 'your documents';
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
