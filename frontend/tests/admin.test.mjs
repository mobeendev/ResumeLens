import assert from 'node:assert/strict';
import test from 'node:test';
import { hooks } from './load-typescript.mjs';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { UrlSegment } from '@angular/router';
import { Subject } from 'rxjs';

const { adminRoute, pages, pageTitle } = await import('../src/app/admin/navigation.ts');
const { Candidates, isCandidate } = await import('../src/app/admin/candidates/candidates.ts');
const { MatchSession } = await import('../src/app/matching/match-session.ts');
const { Api } = await import('../src/app/api.ts');
hooks.deregister();

test('sidebar routes and record IDs resolve in one admin workspace', () => {
  const match = path => adminRoute(path.split('/').map(s => new UrlSegment(s, {})));
  const paths = ['dashboard', 'jobs', 'candidates', 'matching', 'compare', 'shortlisted', 'documents',
    'categories', 'activity', 'settings'];
  assert.deepEqual(pages.map(link => link.path).sort(), paths.sort());
  for (const path of paths) assert.equal(match('admin/' + path).posParams.page.path, path);
  assert.equal(match('admin/jobs/12').posParams.id.path, '12');
  assert.equal(match('admin/candidates/42').posParams.id.path, '42');
  assert.equal(match('admin/jobs/new').posParams.id.path, 'new');
  assert.equal(pageTitle('jobs', 'new'), 'New job');
  for (const path of ['admin/jobs/0', 'admin/jobs/abc', 'admin/other', 'admin/documents/12', 'admin/jobs/1/edit']) {
    assert.equal(match(path), null);
  }
});

test('candidate profiles and shortlist distinguish résumés with the same person name', async t => {
  const { Router } = await import('@angular/router');
  const injector = Injector.create({providers: [
    {provide: Router, useValue: {}}, {provide: Api, useValue: {}},
  ]});
  t.after(() => injector.destroy());
  const candidates = runInInjectionContext(injector, () => new Candidates());
  const docs = [
    {id: 7, name: 'one.pdf', type: 'Resume', details: {person: 'Alex Green'}, jobs: [{id: 3, title: 'Designer'}]},
    {id: 8, name: 'two.pdf', type: 'Resume', details: {person: 'Alex Green'}, jobs: []},
    {id: 9, name: 'manual.pdf', type: 'Manual', details: {}, jobs: []},
  ];
  assert.deepEqual(docs.filter(isCandidate).map(doc => doc.id), [7, 8]);
  candidates.documents = signal(docs);
  candidates.candidateId = signal('8');
  candidates.shortlistOnly = signal(true);
  candidates.shortlist = signal(['one.pdf']);
  assert.equal(candidates.profile().file, 'two.pdf');
  assert.deepEqual(candidates.visible().map(row => row.file), ['one.pdf']);
  candidates.shortlistOnly.set(false);
  candidates.jobFilter.set('unlinked');
  assert.deepEqual(candidates.visible().map(row => row.file), ['two.pdf']);
});

test('matching and comparison reuse a run, reject changed inputs and ignore late results after sign-out', t => {
  const pending = new Subject();
  let calls = 0;
  const injector = Injector.create({providers: [
    {provide: Api, useValue: {matchJob: () => { calls++; return pending; }}},
  ]});
  t.after(() => injector.destroy());
  const session = runInInjectionContext(injector, () => new MatchSession());
  const job = {id: 7, title: 'Engineer', description: 'Git and Docker', documents: ['cv.pdf']};
  session.run(job);
  session.run(job);
  assert.equal(calls, 1);
  const result = { job_id: 7, candidates: [] };
  pending.next(result);
  assert.equal(session.get({...job}).data, result);
  assert.equal(session.get({...job, description: 'Python'}), undefined);
  assert.equal(session.get({...job, documents: []}), undefined);
  session.run(job);
  session.clear();
  pending.next(result);
  assert.equal(session.get(job), undefined);
  pending.complete();
});
