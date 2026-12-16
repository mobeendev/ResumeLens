import { Component, computed, effect, ElementRef, inject, signal, viewChild } from '@angular/core';

import { Api, errorMessage } from '../api';
import { DocumentInfo, DocumentTypes } from '../models';

/** A choice in the change-type list. */
interface Choice {
  type: string;
  subtype: string | null;
  text: string; // "Bank invoice › Car"
}

/** A row of the list: the file, and its place in the whole list (staggers the search sweep). */
interface Row {
  document: DocumentInfo;
  row: number;
}

/** A type's files, split by subtype (subtype null: files with no subtype, listed first). */
interface Group {
  label: string; // the type, or "Not classified"
  names: string[];
  subgroups: { subtype: string | null; names: string[]; rows: Row[] }[];
}

@Component({
  selector: 'app-sidebar',
  styleUrl: './sidebar.css',
  templateUrl: './sidebar.html',
})
export class Sidebar {
  protected api = inject(Api);

  protected documents = signal<DocumentInfo[]>([]);
  protected types = signal<DocumentTypes>({});
  protected indexing = signal(''); // name of the file being uploaded, '' when idle
  protected error = signal('');
  protected dragging = signal(false);
  protected editing = signal(''); // the file whose type is being changed, '' when none
  protected picked = signal(-1); // the choice picked in the open change-type list (-1: none)

  private picker = viewChild<ElementRef<HTMLSelectElement>>('picker');

  /** Every type and subtype, for the change-type list. */
  protected choices = computed<Choice[]>(() =>
    Object.entries(this.types()).flatMap(([type, subtypes]): Choice[] =>
      subtypes.length
        ? subtypes.map((subtype) => ({ type, subtype, text: `${type} › ${subtype}` }))
        : [{ type, subtype: null, text: type }],
    ),
  );

  /**
   * The files grouped by type, in the backend's order, then by subtype. Files with no type,
   * or a type or subtype that has since been removed from the list, go under "Not classified"
   * or straight under their type.
   */
  protected groups = computed<Group[]>(() => {
    const types = this.types();
    const typeOf = (d: DocumentInfo) => (d.type && d.type in types ? d.type : null);
    const subtypeOf = (d: DocumentInfo) => (d.subtype && types[d.type!]?.includes(d.subtype) ? d.subtype : null);
    let row = 0;
    return [...Object.keys(types), null].flatMap((type) => {
      const inType = this.documents().filter((d) => typeOf(d) === type);
      if (!inType.length) return [];
      const subgroups = [null, ...(type ? types[type] : [])].flatMap((subtype) => {
        const documents = inType.filter((d) => subtypeOf(d) === subtype);
        if (!documents.length) return [];
        const rows = documents.map((document) => ({ document, row: row++ }));
        return [{ subtype, names: documents.map((d) => d.name), rows }];
      });
      return [{ label: type ?? 'Not classified', names: inType.map((d) => d.name), subgroups }];
    });
  });

  constructor() {
    this.load();
    this.api.getTypes().subscribe({
      next: (types) => this.types.set(types),
      error: (error) => this.error.set(errorMessage(error)),
    });
    effect(() => this.picker()?.nativeElement.focus()); // the change-type list, when it opens
  }

  load() {
    this.api.getDocuments().subscribe({
      next: (documents) => this.documents.set(documents),
      error: (error) => this.error.set(errorMessage(error)),
    });
  }

  /** What the model copied from the file, for the line under its name. */
  summary(document: DocumentInfo) {
    const parts = Object.values(document.details);
    if (document.suggested) parts.unshift(`looks like: ${document.suggested}`);
    return parts.join(', ');
  }

  /** The same, with each detail's name, for the tooltip. */
  detailsTitle(document: DocumentInfo) {
    return Object.entries(document.details)
      .map(([name, value]) => `${name}: ${value}`)
      .join('\n');
  }

  isChoice(choice: Choice, document: DocumentInfo) {
    return choice.type === document.type && choice.subtype === (document.subtype ?? null);
  }

  toggleEditing(document: DocumentInfo) {
    if (this.editing() === document.name) {
      this.editing.set('');
      return;
    }
    this.editing.set(document.name);
    this.picked.set(this.choices().findIndex((choice) => this.isChoice(choice, document)));
  }

  /** Save is off until a different type is picked. */
  canSave(document: DocumentInfo) {
    const choice = this.choices()[this.picked()];
    return !!choice && !this.isChoice(choice, document);
  }

  /**
   * Saves the picked type. Only the Save button calls this: on Windows an arrow key on a closed
   * list changes its value and fires (change), which would save the next type at once.
   */
  saveType(name: string) {
    const choice = this.choices()[this.picked()];
    this.error.set('');
    this.api.setType(name, choice.type, choice.subtype).subscribe({
      next: () => {
        this.editing.set('');
        this.load();
      },
      error: (error) => this.error.set(errorMessage(error)),
    });
  }

  /** A group's checkbox: ticked when all its files are, half-ticked when some are. */
  allTicked(names: string[]) {
    return names.every((name) => this.isSelected(name));
  }

  someTicked(names: string[]) {
    return names.some((name) => this.isSelected(name)) && !this.allTicked(names);
  }

  /** Ticks every file of a group, or unticks them all when they already are. */
  tickAll(names: string[]) {
    const untick = this.allTicked(names);
    this.api.selected.update((selected) =>
      untick ? selected.filter((n) => !names.includes(n)) : [...new Set([...selected, ...names])],
    );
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
