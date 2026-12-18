import { Component, computed, input, output } from '@angular/core';

import { person } from '../api';
import { MatchIcon } from '../matching/match-icon';
import type { DocumentInfo, Source } from '../models';

@Component({
  selector: 'app-skill-grid',
  imports: [MatchIcon],
  templateUrl: './skill-grid.html',
  styleUrl: './skill-grid.css',
})
export class SkillGrid {
  readonly terms = input.required<string[]>();
  readonly checked = input.required<string[]>();
  readonly skipped = input.required<string[]>();
  readonly sources = input.required<Source[]>();
  readonly files = input<DocumentInfo[]>();
  readonly active = input<Source>();
  readonly skill = input<string>();
  readonly choose = output<{ source: Source; skill: string }>();

  // Build rows from the files actually checked, including files with no hits.
  protected rows = computed(() => {
    const byFile = new Map<string, Map<string, { source: Source; literal: string; titleOnly: boolean }>>();
    for (const source of this.sources()) {
      const hits = byFile.get(source.name) ?? new Map();
      for (const hit of source.skills ?? []) hits.set(hit.term, { source, ...hit });
      byFile.set(source.name, hits);
    }
    const labels = new Map(this.files()?.map(file => [file.name, person(file)?.name ?? file.name]));
    return this.checked().map(name => {
      const cells = this.terms().map(term => byFile.get(name)?.get(term));
      return { name, label: labels.get(name) ?? name, cells, complete: cells.every(hit => hit && !hit.titleOnly) };
    });
  });
  protected matches = computed(() => this.rows().filter(row => row.complete));
  protected summary = computed(() => {
    const matches = this.matches();
    if (matches.length > 3) return matches.length + ' résumés';
    return new Intl.ListFormat('en', { type: 'conjunction' }).format(matches.map(row => row.label));
  });
}
