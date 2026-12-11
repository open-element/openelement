import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { compileServerComponentModule } from '../../src/internal/compiler/semantic-core/server-component.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { FILE, SOURCE, generatedModule } from './generated-leaf.claim.browser-testlib.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';
import {
  buildGeneratedChunk,
  LEAF_RUNTIME_ENTRY,
  loadGeneratedClaimBundle,
} from './testlib/generated-claim-bundle.ts';
import type { Recipe } from '../../../element/src/internal/compiled/runtime/recipe.ts';
import type { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import type * as observerApi from './generated-leaf.claim-browser-observers.ts';

const compositionSource = `import { signal } from '@openelement/element';
function Duo(props) {
  const label = signal('x');
  const item = <span class="item">{label.value}</span>;
  return <div class="duo">{item}{item}</div>;
}
function Frame(props) {
  return <div class="frame">{props.children}{props.children}</div>;
}
function Page(props) {
  const label = signal('x');
  return <section class="page"><Frame><b class="only">{label.value}</b></Frame></section>;
}
`;
const syncSource =
  'export function Leaf(props: { name: string }) { return <p id="leaf">{props.name}</p>; }\n';

const orderRecipes = [
  'Twice',
  'Flat',
  'Empty',
  'Cased',
  'Repeat',
  'Adversarial',
  'Wrapped',
  'Mixed',
  'Bound',
  'Echo',
  'Field',
  'Deep',
] as const;

type Factory = (scope: LifetimeScope, host: object) => Recipe;
type RecipeName = (typeof orderRecipes)[number] | 'Leaf' | 'Duo' | 'Page';
type RecipeExports = { [Name in RecipeName as `create${Name}Recipe`]: Factory };

export interface ClaimWindow {
  __oeClaim: typeof observerApi & RecipeExports;
}

type Ssr = (props: object, host: { bindings: object }) => string;
interface ClaimProducers {
  Deep__ssr(): string;
  Leaf__ssr: Ssr;
  Duo__ssr: Ssr;
  Page__ssr: Ssr;
  Leaf(props: { name: string }): string;
  signal: typeof observerApi.signal;
}

export async function buildClaimFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'oe-leaf-claim-'));
  try {
    const order = generatedModule(SOURCE);
    const sync = generatedModule(syncSource);
    const composition = generatedModule(compositionSource, '/proj/src/m08-composition-ssr.tsx');
    const server = compileServerComponentModule(syncSource, FILE);
    expect(server).not.toBeNull();
    expect(server!.code).toContain('__h(');
    expect(sync).not.toContain('__h(');

    // Server consumers use the compiler's ordinary package import. The fixture
    // lives outside the checkout, so expose the installed workspace resolution.
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
    const node = await loadGeneratedClaimBundle<ClaimProducers>(
      dir,
      {
        'order.js': order,
        'sync.js': sync,
        'composition.js': composition,
        'server.ts': server!.code,
      },
      [
        "export { Deep__ssr } from './order.js';",
        "export { Leaf__ssr } from './sync.js';",
        "export { Duo__ssr, Page__ssr } from './composition.js';",
        "export { Leaf } from './server.ts';",
        `export { signal } from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};`,
      ],
    );

    const observers = fileURLToPath(
      new URL('./generated-leaf.claim-browser-observers.ts', import.meta.url),
    );
    // Only the owner/range tests observe the generated runtime calls. All exports
    // other than the observed operations still resolve to the actual leaf entry.
    writeFileSync(
      join(dir, 'observed-runtime.ts'),
      `export * from ${JSON.stringify(LEAF_RUNTIME_ENTRY)};\n` +
        `export { bindSignalWrites, claimRecipe, claimStaticSiblingRange } from ${JSON.stringify(observers)};\n`,
    );
    const observed = order.replace(
      JSON.stringify(GENERATED_LEAF_RUNTIME_SPECIFIER),
      '"./observed-runtime.ts"',
    );
    expect(observed).not.toBe(order);
    writeFileSync(join(dir, 'order.js'), observed);
    const entry = join(dir, 'browser.ts');
    const factories = orderRecipes.map((name) => `create${name}Recipe`).join(', ');
    writeFileSync(
      entry,
      [
        `export * from ${JSON.stringify(observers)};`,
        `export { ${factories} } from './order.js';`,
        "export { createLeafRecipe } from './sync.js';",
        "export { createDuoRecipe, createPageRecipe } from './composition.js';",
      ].join('\n'),
    );
    const browser = await buildGeneratedChunk(dir, entry, '__oeClaim');
    return { browser: browser.code, node };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
