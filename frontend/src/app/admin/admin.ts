import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, HostListener, inject, signal, untracked } from '@angular/core';
import { MatchIcon } from '../matching/match-icon';
import { Matching, MatchSession } from '../matching/matching';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { finalize, forkJoin, Observable, Subject, Subscription, takeUntil } from 'rxjs';

import { Api, detailsTitle, documentSummary, errorMessage, fileUrl, person } from '../api';
import { Category, DocumentInfo, DocumentTypes, Job } from '../models';

import { Candidates, isCandidate } from './candidates/candidates';
import { Dashboard } from './dashboard';
import { pageTitle } from './navigation';
import { Shell } from './shell';
import { Workspace } from './workspace';

/** A choice in the change-type list. */
interface Choice {
  type: string;
  subtype: string | null;
  text: string; // "Bank invoice › Car"
}

/** The open job's editable fields. */
interface JobFields {
  category: number;
  title: string;
  description: string;
}

/** The open job: a new one (id null) or one being edited, with its linked résumés. */
interface JobForm extends JobFields {
  id: number | null;
  documents: string[];
}

/**
 * A file in the upload queue. Files go one at a time; a failure doesn't stop the rest. A file
 * whose name is taken waits for a choice (replace, keep both, skip): the name is the document's
 * ID, so uploading a second "CV.pdf" would replace another candidate's résumé.
 */
interface Upload {
  id: number;
  file: File;
  name: string; // the name it's saved as: the file's own, or "CV (2).pdf" to keep both
  job: number | null; // the job it's linked to, or null (the All documents box)
  status: 'conflict' | 'waiting' | 'uploading' | 'done' | 'failed' | 'skipped';
  error?: string; // why it failed
  type?: string | null; // the type the model gave it, once uploaded
  existing?: DocumentInfo; // with a conflict: the uploaded document of that name
}

/** How long a notice ("Saved …") stays before it fades; errors stay until closed. */
const NOTICE_MS = 6000;

/**
 * The admin page (/admin): categories, their jobs, the résumés linked to each job, and every
 * uploaded document. A category has many jobs; a job and a résumé link many to many. Every
 * change sends the admin password; a 401 asks for it again.
 */
@Component({
  imports: [DatePipe, NgTemplateOutlet, Matching, MatchIcon, RouterLink, Shell, Dashboard, Candidates],
  selector: 'app-admin',
  styleUrls: ['./admin.css', './library.css'],
  templateUrl: './admin.html',
})
export class Admin {
  protected api = inject(Api);
  private router = inject(Router);
  protected summary = documentSummary;
  protected detailsTitle = detailsTitle;

  protected fileUrl = fileUrl;
  protected workspace = inject(Workspace);
  private matches = inject(MatchSession);
  private route = inject(ActivatedRoute);
  private params = toSignal(this.route.paramMap, { requireSync: true });
  private query = toSignal(this.route.queryParamMap, { requireSync: true });
  protected page = computed(() => this.params().get('page') ?? 'dashboard');
  protected routeId = computed(() => this.params().get('id'));
  protected title = computed(() => pageTitle(this.page(), this.routeId()));
  protected today = new Date();
  protected ready = signal(false);
  protected loadError = signal('');
  protected jobError = signal('');
  private loading?: Subscription;
  private sessionEnded = new Subject<void>();
  protected saving = signal(false);

  protected linking = signal(false);
  private linkRevision = 0;
  private comparisonJob = signal<number | null>(null);
  protected initialMatch = computed(() => {
    const requested = this.query().get('job');
    if (requested !== null) return this.jobs().find(j => j.id === Number(requested))?.id;
    return this.jobs().find(j => j.id === this.comparisonJob())?.id
      ?? this.jobs().find(j => j.documents)?.id ?? this.jobs()[0]?.id;
  });
  protected missingMatch = computed(() => this.query().has('job') && !this.initialMatch());

  protected showMatch(id: number, page = this.page()) {
    this.comparisonJob.set(id);
    this.router.navigate(['/admin', page], { queryParams: { job: id } });
  }

  protected compare() {
    const id = this.form()?.id;
    if (id) this.showMatch(id, 'compare');
  }

  protected dashboardUpload(event: Event) {
    if (!(event.target as HTMLInputElement).files?.length) return;
    this.router.navigate(['/admin/documents']);
    this.onPick(event, null);
  }

  protected candidates = computed(() => this.documents().filter(isCandidate));
  protected shortlist = computed(() => {
    const stars = new Set(this.workspace.stars());
    return this.candidates().filter(doc => stars.has(String(doc.id ?? doc.name))).map(doc => doc.name);
  });

  protected toggleShortlist(name: string) {
    const doc = this.candidates().find(candidate => candidate.name === name);
    if (!doc) return;
    const id = String(doc.id ?? doc.name);
    const stars = this.workspace.stars();
    const added = !stars.includes(id);
    this.workspace.setStars(added ? [...stars, id] : stars.filter(value => value !== id));
    this.workspace.record((added ? 'Shortlisted ' : 'Removed from shortlist · ') + (person(doc)?.name ?? doc.name));
  }

  protected signedIn = signal(false);
  protected reveal = signal(false);
  protected checking = signal(false);
  protected jobFilter = signal('');
  protected linkStatus = computed(() => this.query().get('status') ?? (this.query().get('unlinked') === '1' ? 'unlinked' : ''));

  protected filterByLink(value: string) {
    this.router.navigate(['/admin/documents'], { queryParams: { status: value || null }, replaceUrl: true });
  }
  protected password = signal(''); // typed in the sign-in form
  protected error = signal('');
  protected notice = signal(''); // what the last change did
  private noticeTimer = 0;
  protected queue = signal<Upload[]>([]);
  private uploadId = 0;
  protected dragging = signal('');  // which upload box a file is dragged over

  protected categories = signal<Category[]>([]);
  protected jobs = signal<Job[]>([]);
  protected documents = signal<DocumentInfo[]>([]);
  protected types = signal<DocumentTypes>({});

  protected newCategory = signal('');
  protected renaming = signal<number | null>(null); // the category whose name is being edited
  protected newName = signal('');
  protected form = signal<JobForm | null>(null); // the open job
  private saved = signal<JobFields | null>(null); // the open job as last loaded or saved
  protected confirmingJob = signal(false); // "Delete this job?" is showing
  protected confirmingDocument = signal(''); // the file whose "Delete?" is showing
  protected editing = signal(''); // the file whose type is being changed
  protected picked = signal(-1); // the choice picked in its change-type list (-1: none)
  protected linkFilter = signal(''); // typed above the job's résumé checklist
  protected documentFilter = signal(''); // typed above the All documents table

  protected visibleJobs = computed(() => {
    const query = this.jobFilter().trim().toLowerCase();
    return this.jobs().filter(job => (job.title + ' ' + job.category).toLowerCase().includes(query));
  });

  /** The file being uploaded, '' when idle. */
  protected uploading = computed(() => this.queue().find((item) => item.status === 'uploading')?.name ?? '');

  /** Documents linked to no job: résumés still waiting for one. */
  protected unlinked = computed(() => this.documents().filter((document) => !document.jobs.length).length);

  /** The open job has changes that aren't saved. */
  protected dirty = computed(() => {
    const form = this.form();
    const saved = this.saved();
    if (!form) return false;
    if (!saved) return !!(form.title.trim() || form.description.trim()); // a new job
    return form.category !== saved.category || form.title !== saved.title || form.description !== saved.description;
  });

  /** The documents shown in the job's checklist and in the table, narrowed by their filter. */
  protected linkable = computed(() => this.filtered(this.linkFilter()));
  protected listed = computed(() => {
    const rows = this.filtered(this.documentFilter());
    if (this.linkStatus() === 'unlinked') return rows.filter(row => !row.jobs.length);
    if (this.linkStatus() === 'linked') return rows.filter(row => row.jobs.length);
    return rows;
  });

  /** Every type and subtype, for the change-type list. */
  protected choices = computed<Choice[]>(() =>
    Object.entries(this.types()).flatMap(([type, subtypes]): Choice[] =>
      subtypes.length
        ? subtypes.map((subtype) => ({ type, subtype, text: `${type} › ${subtype}` }))
        : [{ type, subtype: null, text: type }],
    ),
  );

  constructor() {
    const saved = this.api.adminPassword();
    if (saved) this.signIn(saved);

    // A direct URL, a sidebar link and browser history all open the same editor.
    effect(onCleanup => {
      const page = this.page();
      const id = this.routeId();
      if (!this.signedIn() || !this.ready()) return;
      untracked(() => {
        this.closeForm();
        this.editing.set('');
        this.confirmingDocument.set('');
        this.renaming.set(null);
        this.jobError.set('');
        this.linkFilter.set('');
        if (page === 'documents') this.documentFilter.set('');
        window.scrollTo(0, 0);
        if (page !== 'jobs' || !id) return;
        if (id === 'new') {
          const requested = Number(this.query().get('category'));
          const category = this.categories().find(c => c.id === requested) ?? this.categories()[0];
          if (category) this.form.set({ id: null, category: category.id, title: '', description: '', documents: [] });
          return;
        }
        const request = this.api.getJob(Number(id)).subscribe({
          next: job => {
            const fields = { category: job.category_id, title: job.title, description: job.description };
            this.saved.set(fields);
            this.form.set({ id: job.id, ...fields, documents: job.documents });
            this.comparisonJob.set(job.id);
          },
          error: e => this.jobError.set(errorMessage(e)),
        });
        onCleanup(() => request.unsubscribe());
      });
    });

    effect(() => {
      const query = this.query();
      if (['matching', 'compare'].includes(this.page()) && query.has('job')) {
        this.comparisonJob.set(Number(query.get('job')));
      }
    });
  }

  canLeave(leavingAdmin = false) {
    if (this.saving()) return false;
    if (this.dirty() && !window.confirm('Discard unsaved changes to this job?')) return false;
    return !leavingAdmin || !this.queue().some(item => ['uploading', 'waiting', 'conflict'].includes(item.status))
      || window.confirm('Leave and clear pending uploads? Files already sent may still finish uploading.');
  }

  ngOnDestroy() {
    this.endSessionRequests();
    this.sessionEnded.complete();
  }

  private endSessionRequests() {
    this.sessionEnded.next();
    this.loading?.unsubscribe();
    this.queue.set([]);
    this.clearMessages();
  }

  @HostListener('window:beforeunload', ['$event'])
  protectEdits(event: BeforeUnloadEvent) {
    if (this.dirty() || this.uploading()) event.preventDefault();
  }

  signIn(password: string) {
    if (this.checking() || !password) return;
    this.checking.set(true);
    this.error.set('');
    this.api.checkAdmin(password).pipe(takeUntil(this.sessionEnded)).subscribe({
      next: () => {
        this.checking.set(false);
        this.reveal.set(false);
        this.api.setAdminPassword(password);
        this.password.set('');
        this.signedIn.set(true);
        this.workspace.record('Opened the admin workspace');
        this.api.getTypes().pipe(takeUntil(this.sessionEnded)).subscribe({
          next: types => this.types.set(types), error: e => this.fail(e),
        });
        this.load();
      },
      error: (error) => {
        this.signOut();
        this.checking.set(false);
        this.error.set(errorMessage(error));
      },
    });
  }

  /** The Sign out button: asks first when the open job has unsaved changes. */
  protected signOutButton() {
    if (this.canLeave(true)) this.signOut();
  }

  signOut() {
    this.api.setAdminPassword('');
    this.signedIn.set(false);
    this.endSessionRequests();
    this.documents.set([]);
    this.categories.set([]);
    this.jobs.set([]);
    this.newCategory.set('');
    this.newName.set('');
    this.jobFilter.set('');
    this.ready.set(false);
    this.matches.clear();
    this.workspace.clear();
    this.comparisonJob.set(null);
    this.closeForm();
  }

  /** Sends a request; on success runs `done`, on failure shows why (a 401 signs out). */
  private run<T>(request: Observable<T>, done: (value: T) => void) {
    this.clearMessages();
    request.pipe(takeUntil(this.sessionEnded)).subscribe({ next: done, error: (error) => this.fail(error) });
  }

  private fail(error: unknown) {
    if ((error as { status?: number }).status === 401) this.signOut();
    this.error.set(errorMessage(error));
  }

  private say(notice: string) {
    clearTimeout(this.noticeTimer);
    this.notice.set(notice);
    this.noticeTimer = setTimeout(() => this.notice.set(''), NOTICE_MS);
  }

  protected clearMessages() {
    clearTimeout(this.noticeTimer);
    this.error.set('');
    this.notice.set('');
  }

  /** Reloads the lists, and the open job's linked résumés. */
  protected load() {
    this.loadError.set('');
    this.loading?.unsubscribe();
    this.loading = forkJoin({
      categories: this.api.getCategories(), jobs: this.api.getJobs(), documents: this.api.getDocuments(),
    }).subscribe({
      next: data => {
        this.categories.set(data.categories);
        this.jobs.set(data.jobs);
        this.documents.set(data.documents);
        this.ready.set(true);
      },
      error: e => {
        if (this.ready()) this.fail(e);
        else this.loadError.set(errorMessage(e));
      },
    });
    const id = this.form()?.id;
    if (id != null) {
      const revision = ++this.linkRevision;
      this.api.getJob(id).pipe(takeUntil(this.sessionEnded)).subscribe({
        next: job => {
          if (this.form()?.id === job.id && revision === this.linkRevision) this.edit({ documents: job.documents });
        },
        error: e => this.fail(e),
      });
    }
  }

  private filtered(text: string) {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return this.documents();
    return this.documents().filter((document) => {
      const haystack = [document.name, this.typeText(document), documentSummary(document)].join(' ').toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  }

  // Categories

  addCategory(event: Event) {
    event.preventDefault();
    this.run(this.api.addCategory(this.newCategory()), (category) => {
      this.newCategory.set('');
      this.say(`Added ${category.name}. Choose New job to create an opening.`);
      this.workspace.record(`Added category · ${category.name}`);
      this.load();
    });
  }

  startRename(category: Category) {
    this.renaming.set(category.id);
    this.newName.set(category.name);
  }

  rename(event: Event, id: number) {
    event.preventDefault();
    this.run(this.api.renameCategory(id, this.newName()), () => {
      this.renaming.set(null);
      this.workspace.record(`Renamed category · ${this.newName()}`);
      this.load();
    });
  }

  deleteCategory(category: Category) {
    this.run(this.api.deleteCategory(category.id), () => {
      this.workspace.record(`Deleted category · ${category.name}`);
      this.say(`Deleted the category ${category.name}.`);
      this.load();
    });
  }

  // Jobs

  private closeForm() {
    this.form.set(null);
    this.saved.set(null);
    this.confirmingJob.set(false);
  }

  newJob(category: number) {
    this.router.navigate(['/admin/jobs/new'], { queryParams: { category } });
  }

  openJob(id: number) {
    this.router.navigate(['/admin/jobs', id]);
  }

  close() {
    this.router.navigate(['/admin/jobs']);
  }

  edit(changes: Partial<JobForm>) {
    this.form.update((form) => form && { ...form, ...changes });
  }

  saveJob(event: Event) {
    event.preventDefault();
    if (this.saving() || !this.dirty()) return;
    const form = this.form()!;
    this.saving.set(true);
    const request =
      form.id === null
        ? this.api.addJob(form.category, form.title, form.description)
        : this.api.updateJob(form.id, form.category, form.title, form.description);
    this.run(request.pipe(finalize(() => this.saving.set(false))), (job) => {
      this.saving.set(false);
      const fields = { category: job.category_id, title: job.title, description: job.description };
      this.saved.set(fields);
      this.matches.clear(job.id);
      this.workspace.record((form.id === null ? 'Created job · ' : 'Updated job · ') + job.title);
      this.edit({ id: job.id, ...fields, documents: job.documents });
      if (form.id === null) this.router.navigate(['/admin/jobs', job.id], { replaceUrl: true });
      this.say(form.id === null ? `Added the job ${job.title}. Upload or link résumés to continue.` : `Saved ${job.title}.`);
      this.load();
    });
  }

  deleteJob() {
    const form = this.form()!;
    this.run(this.api.deleteJob(form.id!), () => {
      this.matches.clear(form.id!);
      this.workspace.record(`Deleted job · ${form.title}`);
      if (this.form()?.id === form.id) {
        this.closeForm();
        this.close();
      }
      this.say(`Deleted the job ${form.title}. Its résumés are still uploaded.`);
      this.load();
    });
  }

  /** Links or unlinks one résumé to the open job, at once. */
  toggleLink(name: string) {
    const form = this.form()!;
    const names = form.documents.includes(name)
      ? form.documents.filter((n) => n !== name)
      : [...form.documents, name];
    if (this.linking()) return;
    this.linking.set(true);
    this.linkRevision++;
    const update = this.api.setJobDocuments(form.id!, names).pipe(finalize(() => this.linking.set(false)));
    this.run(update, (job) => {
      this.matches.clear(job.id);
      this.workspace.record((names.includes(name) ? 'Linked ' : 'Unlinked ') + name + ' · ' + job.title);
      if (this.form()?.id === job.id) this.edit({ documents: job.documents });
      this.load();
    });
  }

  // Documents

  onPick(event: Event, job: number | null) {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = ''; // so picking the same file again still triggers a change
    this.enqueue(files, job);
  }

  onDrop(event: DragEvent, job: number | null) {
    event.preventDefault();
    this.dragging.set('');
    this.enqueue([...(event.dataTransfer?.files ?? [])], job);
  }

  /** The queue's files for one upload box: a job's, or (null) the All documents box's. */
  protected queueFor(job: number | null) {
    return this.queue().filter((item) => item.job === job);
  }

  /**
   * Adds files to the queue and starts it. A name already uploaded, or already in the queue,
   * waits for a choice. Names are compared ignoring case: on Windows "cv.pdf" is "CV.pdf".
   */
  private enqueue(files: File[], job: number | null) {
    if (!files.length) return;
    this.clearMessages();
    // Finished files of an earlier batch make room for this one; failed ones stay to retry.
    this.queue.update((queue) => queue.filter((item) => item.status !== 'done' && item.status !== 'skipped'));
    for (const file of files) {
      const existing = this.documents().find((document) => same(document.name, file.name));
      const queued = this.queue().some((item) => item.status !== 'skipped' && same(item.name, file.name));
      const status = existing || queued ? 'conflict' : 'waiting';
      this.queue.update((queue) => [...queue, { id: ++this.uploadId, file, name: file.name, job, status, existing }]);
    }
    this.pump();
  }

  /** A choice for a file whose name is taken. */
  protected resolve(item: Upload, choice: 'replace' | 'keep' | 'skip') {
    if (choice === 'skip') this.setUpload(item.id, { status: 'skipped' });
    else this.setUpload(item.id, { status: 'waiting', name: choice === 'keep' ? this.freeName(item) : item.name });
    this.pump();
  }

  protected retry(item: Upload) {
    this.setUpload(item.id, { status: 'waiting', error: undefined });
    this.pump();
  }

  /** Files of this box still waiting for a choice or their turn. */
  protected hasPending(job: number | null) {
    return this.queueFor(job).some((item) => item.status === 'waiting' || item.status === 'conflict');
  }

  /** Clears the finished files from the list (done, skipped, failed). */
  protected clearFinished(job: number | null) {
    this.queue.update((queue) =>
      queue.filter((item) => item.job !== job || item.status === 'waiting' || item.status === 'uploading' || item.status === 'conflict'),
    );
  }

  /** "CV.pdf" → "CV (2).pdf" ("CV (2).pdf" → "CV (3).pdf"), or the next number, until no document or queued file has that name. */
  private freeName(item: Upload) {
    const dot = item.name.lastIndexOf('.');
    const [stem, extension] = dot > 0 ? [item.name.slice(0, dot), item.name.slice(dot)] : [item.name, ''];
    const numbered = stem.match(/^(.*) \((\d+)\)$/); // "CV (2)" goes on as "CV (3)", not "CV (2) (2)"
    const base = numbered ? numbered[1] : stem;
    const taken = [
      ...this.documents().map((document) => document.name),
      ...this.queue().filter((other) => other.id !== item.id && other.status !== 'skipped').map((other) => other.name),
    ];
    for (let n = numbered ? Number(numbered[2]) + 1 : 2; ; n++) {
      const name = `${base} (${n})${extension}`;
      if (!taken.some((other) => same(other, name))) return name;
    }
  }

  private setUpload(id: number, changes: Partial<Upload>) {
    this.queue.update((queue) => queue.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  }

  /** Uploads the next waiting file, unless one is already going; says how it went when none is left. */
  private pump() {
    if (!this.signedIn() || this.uploading()) return;
    const next = this.queue().find((item) => item.status === 'waiting');
    if (!next) return this.summarize();
    this.setUpload(next.id, { status: 'uploading' });
    // A renamed file ("Keep both") is sent under its new name: the server saves it as the file's name.
    const file = next.name === next.file.name ? next.file : new File([next.file], next.name, { type: next.file.type });
    this.api.upload(file, next.job).pipe(takeUntil(this.sessionEnded)).subscribe({
      next: (result) => {
        this.matches.clear();
        // Replacing a file preserves the document ID, but the person may have changed.
        this.removeStar(next.name);
        this.workspace.record(`Uploaded · ${next.name}`);
        this.setUpload(next.id, { status: 'done', type: result.type });
        this.load();
        this.pump();
      },
      error: (error) => {
        this.setUpload(next.id, { status: 'failed', error: errorMessage(error) });
        if (error?.status === 401) return this.fail(error); // signed out: the rest wait for the next sign-in
        this.load();
        this.pump();
      },
    });
  }

  /** Once the queue is idle: a notice, or an error when some files failed (the list says why). */
  private summarize() {
    const queue = this.queue();
    const count = (status: Upload['status']) => queue.filter((item) => item.status === status).length;
    const [done, failed, conflicts] = [count('done'), count('failed'), count('conflict')];
    const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
    const waiting = conflicts
      ? `${files(conflicts)} ${conflicts === 1 ? 'has' : 'have'} a name already in use: choose Replace, Keep both or Skip in the list.`
      : '';
    if (failed) this.error.set(`${files(failed)} didn't upload: the list under the upload box says why. ${waiting}`.trim());
    else if (waiting) this.say(waiting);
    else if (done) this.say(`Uploaded ${files(done)}.`);
  }

  /** The line under a queued file's name. */
  protected uploadText(item: Upload) {
    switch (item.status) {
      case 'waiting':
        return 'Waiting';
      case 'uploading':
        return 'Uploading and indexing…';
      case 'done': {
        const renamed = item.name !== item.file.name ? ` (renamed from ${item.file.name})` : '';
        const linked = item.job === null ? '' : ` and linked to ${this.jobs().find((job) => job.id === item.job)?.title ?? 'the job'}`;
        return `Uploaded${renamed}${linked}${item.type ? ` · ${item.type}` : ''}`;
      }
      case 'failed':
        return item.error ?? "Didn't upload";
      case 'skipped':
        return 'Skipped';
      case 'conflict': {
        if (!item.existing) return 'Another file in this upload has the same name.';
        const who = person(item.existing);
        const what = who ? `${who.name}${who.role ? `, ${who.role}` : ''}` : documentSummary(item.existing) || this.typeText(item.existing);
        return `A file with this name is already uploaded (${what}).`;
      }
    }
  }

  private removeStar(name: string) {
    const doc = this.documents().find(file => same(file.name, name));
    if (doc) this.workspace.setStars(this.workspace.stars().filter(id => id !== String(doc.id ?? doc.name)));
  }

  deleteDocument(name: string) {
    this.run(this.api.deleteDocument(name), () => {
      this.confirmingDocument.set('');
      this.matches.clear();
      this.removeStar(name);
      this.workspace.record(`Deleted document · ${name}`);
      this.api.selected.update((names) => names.filter((n) => n !== name));
      if (this.api.preview()?.name === name) this.api.preview.set(null); // its file is gone
      this.say(`Deleted ${name}.`);
      this.load();
    });
  }

  typeText(document: DocumentInfo) {
    if (!document.type) return 'Not classified';
    return document.subtype ? `${document.type} › ${document.subtype}` : document.type;
  }

  isChoice(choice: Choice, document: DocumentInfo) {
    return choice.type === document.type && choice.subtype === (document.subtype ?? null);
  }

  toggleEditing(document: DocumentInfo) {
    if (this.editing() === document.name) {
      this.editing.set('');
      return;
    }
    this.confirmingDocument.set('');
    this.editing.set(document.name);
    this.picked.set(this.choices().findIndex((choice) => this.isChoice(choice, document)));
  }

  confirmDelete(name: string) {
    this.editing.set('');
    this.confirmingDocument.set(name);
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
    this.run(this.api.setType(name, choice.type, choice.subtype), () => {
      this.editing.set('');
      this.matches.clear();
      this.workspace.record(`Changed document type · ${name} · ${choice.text}`);
      this.say(`${name} is now ${choice.text}.`);
      this.load();
    });
  }
}

/** Two file names are the same document: compared ignoring case, as Windows does. */
function same(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase();
}
