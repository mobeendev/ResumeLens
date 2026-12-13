import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';

import { Api, errorMessage } from '../api';
import { AskResponse } from '../models';

interface Turn {
  question: string;
  documents: string[]; // what was ticked when it was asked, so Retry asks the same thing
  response?: AskResponse;
  error?: string;
}

@Component({
  selector: 'app-chat',
  styleUrl: './chat.css',
  templateUrl: './chat.html',
})
export class Chat {
  private api = inject(Api);
  private log = viewChild.required<ElementRef<HTMLElement>>('log');

  protected turns = signal<Turn[]>([]);
  protected text = signal('');
  protected thinking = signal(false);

  send(event: Event) {
    event.preventDefault();
    const question = this.text().trim();
    if (!question || this.thinking()) return;
    this.text.set('');
    this.turns.update((turns) => [...turns, { question, documents: this.api.selected() }]);
    this.run(this.turns().length - 1);
  }

  retry(index: number) {
    this.update(index, { error: undefined });
    this.run(index);
  }

  private run(index: number) {
    const turn = this.turns()[index];
    this.thinking.set(true);
    this.scrollDown();
    this.api.ask(turn.question, turn.documents).subscribe({
      next: (response) => {
        this.update(index, { response });
        this.thinking.set(false);
        this.scrollDown();
      },
      error: (error) => {
        this.update(index, { error: errorMessage(error) });
        this.thinking.set(false);
        this.scrollDown();
      },
    });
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

  /** Splits an answer so its [1], [2] … markers can be highlighted. */
  protected parts(answer: string) {
    return answer.split(/(\[\d+\])/).filter((part) => part !== '');
  }

  protected isCitation(part: string) {
    return /^\[\d+\]$/.test(part);
  }
}
