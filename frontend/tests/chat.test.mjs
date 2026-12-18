import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';

// Run the component logic without a DOM. Node needs help with Angular decorators
// and the extensionless TypeScript imports used in the app.
const hooks = registerHooks({
  resolve(id, ctx, next) {
    return next(id.startsWith('.') && ctx.parentURL?.endsWith('.ts') ? id + '.ts' : id, ctx);
  },
  load(url, ctx, next) {
    if (!url.endsWith('.ts')) return next(url, ctx);
    const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { experimentalDecorators: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    return { format: 'module', source: outputText, shortCircuit: true };
  },
});
const { Api } = await import('../src/app/api.ts');
const { SkillGrid } = await import('../src/app/chat/skill-grid.ts');
const { Evidence } = await import('../src/app/chat/evidence.ts');
hooks.deregister();

function component(t, Type, inputs) {
  const injector = Injector.create({ providers: [{ provide: Api, useValue: {} }] });
  t.after(() => injector.destroy());
  const instance = runInInjectionContext(injector, () => new Type());
  // Stand in for the parent template's signal bindings.
  for (const [key, value] of Object.entries(inputs)) instance[key] = signal(value);
  return instance;
}

const tools = {
  name: 'one.pdf', number: 1, page: 1,
  passages: ['Tools: GitHub, GitFlow, Git.', 'Deployed with Docker.'],
  skills: [
    { term: 'Git', literal: 'Git', passage: 0, titleOnly: false },
    { term: 'Docker', literal: 'Docker', passage: 1, titleOnly: false },
  ],
};
const api = {
  name: 'one.pdf', number: 2, page: 2,
  passages: ['Built a Web API.'],
  skills: [{ term: 'APIs', literal: 'Web API', passage: 0, titleOnly: false }],
};
const title = {
  name: 'two.pdf', number: 3, page: 1,
  passages: ['API Engineer'],
  skills: [{ term: 'APIs', literal: 'API Engineer', passage: 0, titleOnly: true }],
};
const sources = [tools, api, { ...tools, number: 4, name: 'two.pdf' }, title];

test('only direct mentions count, even when two candidates share a name', t => {
  const checked = ['one.pdf', 'two.pdf', 'no-hits.txt'];
  const files = checked.map(name => ({ name, details: { person: 'Alex Lee' } }));
  const grid = component(t, SkillGrid, { checked, files, sources, terms: ['Git', 'APIs', 'Docker'], skipped: [] });
  assert.deepEqual(grid.matches().map(row => row.name), ['one.pdf']);
  assert.equal(grid.rows()[0].cells[1].source, api);
  assert.equal(grid.rows()[1].cells[1].titleOnly, true);
  assert.deepEqual(grid.rows()[2].cells, [undefined, undefined, undefined]);
  grid.checked.set(['two.pdf']);
  assert.deepEqual(grid.matches(), []);
});

test('a shared citation highlights the requested passage and an exact token', t => {
  const pane = component(t, Evidence, { sources, source: tools, skill: 'Git' });
  assert.deepEqual(pane.excerpt(), { heading: 'Tools', before: 'GitHub, GitFlow, ', matched: 'Git', after: '.' });
  pane.skill.set('Docker');
  assert.equal(pane.excerpt().before, 'Deployed with ');
  assert.equal(pane.excerpt().matched, 'Docker');
});

test('skill choices span pages of the same file and reset when the source changes', t => {
  const pane = component(t, Evidence, { sources, source: tools, skill: 'Git' });
  assert.deepEqual(pane.choices().map(choice => choice.source), [tools, tools, api]);
  const choice = pane.choices().find(item => item.skill === 'APIs');
  pane.source.set(choice.source);
  pane.skill.set(choice.skill);
  assert.equal(pane.excerpt().matched, 'Web API');
  pane.source.set(title);
  assert.equal(pane.hit().titleOnly, true);
  pane.source.set(null);
  assert.deepEqual(pane.choices(), []);
  assert.equal(pane.excerpt(), null);
});
