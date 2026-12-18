import { Component, computed, inject, input, output } from '@angular/core';

import { Api, person } from '../api';
import { initials, MatchIcon } from '../matching/match-icon';
import type { DocumentInfo, Source } from '../models';

/** A selection belongs to one answer. Source numbers may repeat on later turns. */
@Component({
  imports: [MatchIcon],
  selector: 'app-evidence',
  templateUrl: './evidence.html',
  styleUrl: './evidence.css',
  host: { role: 'complementary', 'aria-labelledby': 'evidence-heading' },
})
export class Evidence {
  readonly source = input<Source | null>();
  readonly sources = input<readonly Source[]>();
  readonly files = input<readonly DocumentInfo[]>();
  readonly skill = input<string | null>();
  readonly busy = input(false);
  readonly choose = output<{ source: Source; skill: string }>();
  readonly prepare = output<Source>();

  protected api = inject(Api);
  protected file = computed(() => this.files()?.find(file => file.name === this.source()?.name));
  protected candidate = computed(() => person(this.file()));
  protected resume = computed(() => {
    const file = this.file();
    return !file || !!this.candidate() || file.type === 'Resume' || !!file.jobs.length;
  });
  protected initials = computed(() => initials(this.candidate()?.name ?? ''));
  protected format = computed(() => this.source()?.name.match(/\.([a-z0-9]+)$/i)?.[1].toUpperCase());

  // Only combine citations from the same file, including hits on other PDF pages.
  protected choices = computed(() => {
    const source = this.source();
    if (!source) return [];
    return (this.sources() ?? [source])
      .filter(item => item.name === source.name)
      .flatMap(item => (item.skills ?? []).map(hit => ({ source: item, skill: hit.term })));
  });
  protected hit = computed(() => {
    const hits = this.source()?.skills;
    return hits?.find(hit => hit.term === this.skill()) ?? hits?.[0];
  });
  protected excerpt = computed(() => {
    const source = this.source();
    if (!source) return null;
    const hit = this.hit();
    const text = source.passages[hit?.passage ?? 0] || source.snippet;
    if (!hit) return { before: text.length > 320 ? text.slice(0, 320) + '…' : text };

    // Use the actual words returned by the backend. Render text nodes even for HTML-like content.
    const literal = hit.literal.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
    // Mirror the token boundaries in rag.skills, e.g. GitHub must not light up for Git.
    const match = new RegExp('(?<![\\p{L}\\p{N}_.+#/-])' + literal + '(?![\\p{L}\\p{N}_+#/-]|\\.[\\p{L}\\p{N}_])', 'iu').exec(text);
    if (!match) return { before: text };
    const prefix = text.slice(0, match.index);
    const heading = prefix.match(/^([\p{L} &/-]{2,44}):\s*/u);
    return {
      heading: heading?.[1],
      before: prefix.slice(heading?.[0].length ?? 0),
      matched: match[0],
      after: text.slice(match.index + match[0].length),
    };
  });
}
