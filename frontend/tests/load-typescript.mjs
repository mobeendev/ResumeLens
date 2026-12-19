import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';
import '@angular/compiler';

// Run the component logic without a DOM. Node needs help with Angular decorators
// and the extensionless TypeScript imports used in the app.
export const hooks = registerHooks({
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
