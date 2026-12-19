import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, ElementRef, HostListener, inject, input, output, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { person } from '../api';
import { MatchIcon } from '../matching/match-icon';
import type { DocumentInfo, Job } from '../models';
import { pages, sections } from './navigation';
import { Workspace } from './workspace';

@Component({
  selector: 'admin-shell',
  imports: [NgTemplateOutlet, RouterLink, MatchIcon],
  templateUrl: './shell.html',
  styleUrl: './workspace.css',
  host: { '[class.collapsed]': 'workspace.collapsed()' },
})
export class Shell {
  page = input.required<string>();
  candidates = input.required<DocumentInfo[]>();
  jobs = input.required<Job[]>();
  shortlistCount = input.required<number>();
  selectedJob = input<number>();
  logout = output<void>();
  protected sections = sections;
  protected searchKey = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
  protected workspace = inject(Workspace);
  protected query = signal('');
  protected results = computed(() => {
    const search = this.query().trim().toLowerCase();
    const matches = (value: string) => value.toLowerCase().includes(search);
    const candidates = search ? this.candidates().filter(doc => matches([doc.name, ...Object.values(doc.details)].join(' ')))
      .slice(0, 6).map(doc => ({
        label: person(doc)?.name ?? doc.name, hint: doc.name, icon: 'people' as const,
        route: ['/admin/candidates', doc.id ?? doc.name],
      })) : [];
    const jobs = search ? this.jobs().filter(job => matches(job.title + ' ' + job.category))
      .slice(0, 6).map(job => ({
        label: job.title, hint: job.category, icon: 'jobs' as const, route: ['/admin/jobs', job.id],
      })) : [];
    return [...candidates, ...jobs, ...pages.filter(p => matches(p.label)).map(p => ({
      label: p.label, hint: 'Page', icon: p.icon, route: ['/admin', p.path],
    }))];
  });
  private searchDialog = viewChild.required<ElementRef<HTMLDialogElement>>('searchDialog');

  @HostListener('document:keydown', ['$event'])
  protected shortcut(event: KeyboardEvent) {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
      event.preventDefault();
      this.openSearch();
    }
  }

  protected openSearch() {
    this.query.set('');
    this.searchDialog().nativeElement.showModal();
  }
}
