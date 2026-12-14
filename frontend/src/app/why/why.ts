import { Component, computed, input } from '@angular/core';

import { Debug, Stats } from '../models';

/** "Why this answer": what was searched, every chunk found and its scores, and time and cost. */
@Component({
  selector: 'app-why',
  styleUrl: './why.css',
  templateUrl: './why.html',
})
export class Why {
  protected dollars = dollars;

  readonly debug = input.required<Debug>();
  readonly stats = input<Stats>();

  /** The steps in the order they ran, with labels; steps that didn't run are left out. */
  protected steps = computed(() => {
    const seconds = this.stats()?.seconds ?? {};
    const labels: [keyof Stats['seconds'], string][] = [
      ['rewrite', 'Rewrite the follow-up'],
      ['search', 'Search (includes embedding the question at OpenAI)'],
      ['rerank', 'Rerank'],
      ['first_token', 'Model: first words'],
      ['answer', 'Model: whole answer'],
      ['followups', 'Suggest follow-ups'],
    ];
    return labels.filter(([key]) => seconds[key] !== undefined).map(([key, label]) => ({ label, seconds: seconds[key]! }));
  });

  protected kept = computed(() => this.debug().candidates.filter((candidate) => candidate.source !== null).length);
}

/** Small amounts need more decimals: $0.0019 rather than $0.00. */
export function dollars(cost: number) {
  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`;
}
