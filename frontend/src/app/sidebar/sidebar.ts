import { Component, inject, signal } from '@angular/core';

import { Api, errorMessage } from '../api';

@Component({
  selector: 'app-sidebar',
  styleUrl: './sidebar.css',
  templateUrl: './sidebar.html',
})
export class Sidebar {
  protected api = inject(Api);

  protected documents = signal<string[]>([]);
  protected indexing = signal(''); // name of the file being uploaded, '' when idle
  protected error = signal('');
  protected dragging = signal(false);

  constructor() {
    this.load();
  }

  load() {
    this.api.getDocuments().subscribe({
      next: (names) => this.documents.set(names),
      error: (error) => this.error.set(errorMessage(error)),
    });
  }

  onPick(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // so picking the same file again still triggers a change
    if (file) this.upload(file);
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
    const file = event.dataTransfer?.files[0];
    if (file && !this.indexing()) this.upload(file);
  }

  upload(file: File) {
    this.error.set('');
    this.indexing.set(file.name);
    this.api.upload(file).subscribe({
      next: () => {
        this.indexing.set('');
        this.load();
      },
      error: (error) => {
        this.indexing.set('');
        this.error.set(errorMessage(error));
        this.load();
      },
    });
  }

  /** True while a question is searching this file (all files when none are ticked). */
  isSearched(name: string) {
    const searching = this.api.searching();
    return searching !== null && (searching.length === 0 || searching.includes(name));
  }

  /** True while a question is searching other, ticked files but not this one. */
  isSkipped(name: string) {
    return this.api.searching() !== null && !this.isSearched(name);
  }

  /** The last answer's source numbers that came from this file. */
  sourceNumbers(name: string) {
    return this.api.lastSources()[name] ?? [];
  }

  isSelected(name: string) {
    return this.api.selected().includes(name);
  }

  toggle(name: string) {
    this.api.selected.update((names) =>
      names.includes(name) ? names.filter((n) => n !== name) : [...names, name],
    );
  }

  remove(name: string) {
    this.error.set('');
    this.api.deleteDocument(name).subscribe({
      next: () => {
        this.api.selected.update((names) => names.filter((n) => n !== name));
        if (this.api.preview()?.name === name) this.api.preview.set(null); // its file is gone
        this.load();
      },
      error: (error) => this.error.set(errorMessage(error)),
    });
  }
}
