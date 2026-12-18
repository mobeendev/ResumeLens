import { Component, computed, DestroyRef, effect, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';

import { Marked } from 'marked';

import { Api, errorMessage, person } from '../api';
import { Debug, DocumentInfo, Exchange, Source, Stats } from '../models';
import { Why } from '../why/why';
import { MatchIcon } from '../matching/match-icon';
import { Evidence } from './evidence';
import { SkillGrid } from './skill-grid';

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

const SINGLE_FILE_STARTERS = [
  'Summarize this document in three bullets.',
  'Which dates and milestones are mentioned?',
  'Which claims include measurable results?',
  'What details should I verify?',
];

const JOB_STARTERS = [
  'Which requirements are supported by each résumé?',
  'Compare skills and experience in a table.',
  'Which qualifications need verification?',
  'Suggest interview questions based on the job description.',
];

@Component({
  imports: [Why, MatchIcon, Evidence, SkillGrid, NgTemplateOutlet],
  selector: 'app-chat',
  styleUrl: './chat.css',
  templateUrl: './chat.html',
})
export class Chat {
  readonly scopeTitle = input.required<string>();
  readonly files = input.required<DocumentInfo[]>();
  readonly loading = input.required<boolean>();
  readonly skillQuestion = input<string | null>(null);
  protected api = inject(Api);
  private log = viewChild<ElementRef<HTMLElement>>('log');
  private drawer = viewChild<ElementRef<HTMLDialogElement>>('drawer');
  private mobileQuery = window.matchMedia('(max-width: 1079px)');
  private lifetime = new AbortController();
  protected narrow = signal(this.mobileQuery.matches);

  protected turns = signal<Turn[]>([]);
  protected text = signal('');
  protected thinking = signal(false);
  readonly busy = this.thinking.asReadonly();
  readonly hasTurns = computed(() => this.turns().length > 0);
  protected count = computed(() => this.api.selected().length || this.files().length);
  protected canAsk = computed(() => !this.loading() && !this.thinking() && this.count() > 0);
  protected starters = computed(() => {
    if (this.api.job() !== null) return [this.skillQuestion() ?? JOB_STARTERS[0], ...JOB_STARTERS.slice(1)];
    return this.count() === 1 ? SINGLE_FILE_STARTERS : DOCUMENT_STARTERS;
  });
  protected icons = ['compare', 'people', 'help', 'questions'] as const;
  protected selected = signal<{ id: number; source: Source; skill?: string } | null>(null);
  protected selectedTurn = computed(() => this.turns().find(turn => turn.id === this.selected()?.id));

  protected scopeChanged(turn: Turn) {
    const files = this.api.selected();
    return turn.job !== this.api.job() || turn.documents.length !== files.length ||
      turn.documents.some(name => !files.includes(name));
  }
  private turnId = 0;

  constructor() {
    // The chat starts empty (also when coming back from /admin): drop the marks of older answers.
    this.api.lastSources.set({});
    const resize = () => this.narrow.set(this.mobileQuery.matches);
    this.mobileQuery.addEventListener('change', resize);
    inject(DestroyRef).onDestroy(() => {
      this.mobileQuery.removeEventListener('change', resize);
      this.lifetime.abort();
      this.api.searching.set(null);
      this.api.preview.set(null);
    });
    effect(() => {
      if (this.api.preview() || !this.narrow()) this.drawer()?.nativeElement.close();
    });
  }

  protected select(turn: Turn, source: Source, skill = source.skills?.[0]?.term) {
    this.selected.set({ id: turn.id, source, skill });
    this.api.preview.set(null);
    const drawer = this.drawer()?.nativeElement;
    if (this.narrow() && !drawer?.open) drawer?.showModal();
  }

  protected openCitation(event: MouseEvent, turn: Turn) {
    const link = (event.target as Element).closest('a[href^="#citation-"]');
    if (!link) return;
    event.preventDefault();
    const number = Number(link.getAttribute('href')?.slice('#citation-'.length));
    const source = turn.sources?.find(item => item.number === number);
    if (source) this.select(turn, source);
  }

  protected prepare(source: Source) {
    const turn = this.selectedTurn();
    if (!turn || this.thinking()) return;
    this.drawer()?.nativeElement.close();
    const topic = this.selected()?.skill;
    const question = `Suggest interview questions for ${this.label(turn, source.name)}` +
      (topic ? ` about ${topic}` : '') + '. Cite résumé evidence and flag details to verify.';
    this.ask(question, [source.name], turn.job);
  }

  send(event: Event) {
    event.preventDefault();
    const question = this.text().trim();
    if (!question || !this.canAsk()) return;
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
    if (!this.canAsk()) return;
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
    if (this.thinking()) return;
    this.update(index, { error: undefined, sources: undefined, debug: undefined, stats: undefined, followups: undefined, written: false });
    this.run(index);
  }

  /** Starts over: the next question is sent without history. */
  newChat() {
    if (this.thinking()) return;
    this.turns.set([]);
    this.text.set('');
    this.selected.set(null);
    this.api.lastSources.set({});
    this.api.preview.set(null);
  }

  private async run(index: number) {
    const turn = this.turns()[index];
    // Finished exchanges before this one. The backend keeps only the last few.
    const history: Exchange[] = this.turns()
      .slice(0, index)
      .filter((earlier) => earlier.done && earlier.job === turn.job &&
        earlier.documents.length === turn.documents.length &&
        earlier.documents.every(name => turn.documents.includes(name)))
      .map((earlier) => ({ question: earlier.question, answer: earlier.answer! }));

    this.thinking.set(true);
    this.selected.set(null);
    this.api.preview.set(null);
    this.api.searching.set(turn.documents); // the sidebar animates these until the sources arrive
    this.api.lastSources.set({});
    this.scrollDown();

    let answer = '';
    try {
      for await (const event of this.api.ask(turn.question, turn.documents, history, turn.job, this.lifetime.signal)) {
        if (this.lifetime.signal.aborted) return;
        if ('sources' in event) {
          this.update(index, { sources: event.sources });
          const first = event.sources[0];
          if (first) this.selected.set({ id: turn.id, source: first, skill: first.skills?.[0]?.term });
          this.api.searching.set(null);
          this.api.lastSources.set(sourcesByFile(event.sources));
          const files = this.files().filter(file => !turn.documents.length || turn.documents.includes(file.name));
          this.update(index, { files });
        } else if ('debug' in event) {
          this.update(index, { debug: event.debug });
        } else if ('text' in event) {
          answer += event.text;
          this.update(index, { answer, html: this.turns()[index].debug?.comparison ? undefined : markdown.parse(answer, { async: false }) });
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
      if (this.lifetime.signal.aborted) return;
      this.selected.set(null);
      this.update(index, { answer: undefined, html: undefined, error: errorMessage(error) });
      this.api.lastSources.set({}); // the sidebar shouldn't mark sources of a failed answer
    } finally {
      this.thinking.set(false);
      if (!this.lifetime.signal.aborted) {
        this.api.searching.set(null);
        this.scrollDown();
      }
    }
  }

  /**
   * The files a job's or ticked files' answer didn't read. An answer reads only the most
   * relevant few (TOP_K in the backend), so with more résumés than that some are left out.
   * Not for "all documents": there, files unrelated to the question are rightly left out.
   */
  protected unread(turn: Turn): DocumentInfo[] {
    if (!turn.files || !turn.sources?.length || turn.debug?.checked || (turn.job === null && !turn.documents.length)) return [];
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
    return count === 1 ? turn.documents[0] : `${count} selected documents`;
  }

  private update(index: number, changes: Partial<Turn>) {
    this.turns.update((turns) => turns.map((turn, i) => (i === index ? { ...turn, ...changes } : turn)));
  }

  private scrollDown() {
    requestAnimationFrame(() => {
      const log = this.log()?.nativeElement;
      const current = log?.lastElementChild as HTMLElement | null;
      if (log && current) log.scrollTop = current.offsetTop;
    });
  }
}

/**
 * Parse citations as inline Markdown so links and code samples are left intact.
 * Angular sanitizes the rendered answer before insertion.
 */
const markdown = new Marked({
  extensions: [{
    name: 'citation',
    level: 'inline',
    start: text => text.indexOf('['),
    tokenizer(text) {
      const match = /^\[(\d+)\](?!\()/.exec(text);
      if (match) return { type: 'citation', raw: match[0], number: match[1] };
      return undefined;
    },
    renderer(token) {
      return `<a href="#citation-${token['number']}" aria-label="View source ${token['number']}"><mark>${token.raw}</mark></a>`;
    },
  }],
});

/** { "report.pdf": [1, 3], … }: which source numbers came from each file. */
function sourcesByFile(sources: Source[]) {
  const byFile: Record<string, number[]> = {};
  for (const source of sources) {
    (byFile[source.name] ??= []).push(source.number);
  }
  return byFile;
}
