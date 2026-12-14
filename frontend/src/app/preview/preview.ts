import { afterRenderEffect, Component, computed, DestroyRef, ElementRef, inject, linkedSignal, signal, untracked, viewChild } from '@angular/core';

import type { PDFDocumentLoadingTask, RenderTask } from 'pdfjs-dist';

import { Api } from '../api';
import { itemsToHighlight } from './highlight';

/** A highlight box over the page, in CSS pixels. */
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The source a chip opened. A PDF is drawn page by page with pdf.js, with the passages the
 * answer used highlighted on the cited page; other files show those passages as text.
 */
@Component({
  selector: 'app-preview',
  styleUrl: './preview.css',
  templateUrl: './preview.html',
  host: { '(document:keydown.escape)': 'close()' },
})
export class Preview {
  protected api = inject(Api);
  private canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private sheet = viewChild<ElementRef<HTMLElement>>('sheet');

  protected source = computed(() => this.api.preview()!);
  protected isPdf = computed(() => this.source().name.toLowerCase().endsWith('.pdf'));
  protected fileUrl = computed(() => `/api/documents/file?name=${encodeURIComponent(this.source().name)}`);

  protected page = linkedSignal(() => this.source().page ?? 1); // the page on screen: a new source opens at its cited page
  protected pages = signal(0); // pages in the file, 0 until it has loaded
  protected boxes = signal<Box[]>([]);
  protected state = signal<'loading' | 'ready' | 'failed'>('loading');
  protected found = signal(true); // false: the passage couldn't be matched on the page

  private pdf?: { name: string; loading: PDFDocumentLoadingTask }; // the open file, reused across its pages
  private task?: RenderTask;
  private drawing = 0; // counts draws, so a slow older one can't overwrite a newer one

  constructor() {
    // Each open PDF holds a pdf.js worker: release it when the pane closes.
    inject(DestroyRef).onDestroy(() => {
      this.task?.cancel();
      this.pdf?.loading.destroy();
    });
    // Draw whenever the source or the page changes.
    afterRenderEffect(() => {
      const source = this.source();
      const page = this.page();
      const canvas = this.canvas()?.nativeElement;
      const sheet = this.sheet()?.nativeElement;
      if (this.isPdf() && canvas && sheet) untracked(() => this.draw(source.name, source, page, canvas, sheet));
    });
  }

  private async draw(name: string, source: { page?: number; passages: string[] }, pageNumber: number, canvas: HTMLCanvasElement, sheet: HTMLElement) {
    const drawing = ++this.drawing;
    this.task?.cancel();
    this.state.set('loading');
    this.boxes.set([]);
    try {
      const pdfjs = await import('pdfjs-dist'); // loaded on first use: it's a large library
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs'; // copied by angular.json "assets"
      if (this.pdf?.name !== name) {
        this.pdf?.loading.destroy(); // a different file: release the old one
        this.pdf = { name, loading: pdfjs.getDocument({ url: this.fileUrl() }) };
      }
      const document = await this.pdf.loading.promise;
      const page = await document.getPage(pageNumber);
      if (drawing !== this.drawing) return;
      this.pages.set(document.numPages);

      // Fit the page to the pane's width; draw at the screen's pixel density so text is sharp.
      const scale = sheet.clientWidth / page.getViewport({ scale: 1 }).width;
      const viewport = page.getViewport({ scale });
      const density = window.devicePixelRatio || 1;
      canvas.width = Math.floor(viewport.width * density);
      canvas.height = Math.floor(viewport.height * density);
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      this.task = page.render({ canvas, viewport, transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0] });
      await this.task.promise;
      if (drawing !== this.drawing) return;

      // Highlights only on the cited page: the passages came from there.
      if (pageNumber === source.page) {
        const content = await page.getTextContent();
        const items = content.items.filter((item): item is Extract<typeof item, { str: string }> => 'str' in item);
        const marked = itemsToHighlight(items.map((item) => item.str), source.passages);
        const boxes = [...marked].map((index) => {
          const item = items[index];
          const [, , c, d, x, y] = pdfjs.Util.transform(viewport.transform, item.transform);
          const height = Math.hypot(c, d); // the font size, on screen
          return { left: x, top: y - height, width: item.width * scale, height: height * 1.15 };
        });
        if (drawing !== this.drawing) return;
        this.boxes.set(boxes.filter((box) => box.width > 0));
        this.found.set(boxes.length > 0);
        // Bring the first highlight into view.
        requestAnimationFrame(() => sheet.querySelector('.box')?.scrollIntoView({ block: 'center' }));
      }
      this.state.set('ready');
    } catch (error) {
      if ((error as Error)?.name === 'RenderingCancelledException') return; // a newer draw took over
      console.error(error);
      if (drawing === this.drawing) this.state.set('failed');
    }
  }

  protected go(step: number) {
    this.page.update((page) => Math.min(Math.max(page + step, 1), this.pages()));
  }

  close() {
    this.api.preview.set(null);
  }
}
