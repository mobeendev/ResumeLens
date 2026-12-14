import { Component, computed, inject } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';

import { Api } from '../api';

/** The source a chip opened: a PDF at its page, or the passage the answer used for other files. */
@Component({
  selector: 'app-preview',
  styleUrl: './preview.css',
  templateUrl: './preview.html',
  host: { '(document:keydown.escape)': 'close()' },
})
export class Preview {
  protected api = inject(Api);
  private sanitizer = inject(DomSanitizer);

  protected source = computed(() => this.api.preview()!);
  protected isPdf = computed(() => this.source().name.toLowerCase().endsWith('.pdf'));

  /** The uploaded file; browsers' PDF viewers open it at #page=N. */
  protected url = computed(() => {
    const { name, page } = this.source();
    return `/api/documents/file?name=${encodeURIComponent(name)}#page=${page ?? 1}`;
  });

  /**
   * Our own backend path, so it is safe to load in the iframe. A computed, not a method:
   * a new trusted-URL object on every check would set the iframe's src again and reload the PDF.
   */
  protected frameUrl = computed(() => this.sanitizer.bypassSecurityTrustResourceUrl(this.url()));

  close() {
    this.api.preview.set(null);
  }
}
