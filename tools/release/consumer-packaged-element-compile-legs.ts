/**
 * consumer-packaged-element-compile-legs.ts — the author/Vite-compile and
 * generated-CE legs of the packed-Element consumer proof
 * (tools/release/consumer-packaged-element.ts).
 *
 * One scratch author project installed from the packed tarballs only: the
 * counter component compiles through the packed compiler's Vite plugin, its
 * emitted module/map are written into the plain-HTML consumer tree, the packed
 * declaration graph is walked, and the generated Native Custom Element
 * registers and upgrades from plain HTML.
 */

import { strict as assert } from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from 'typescript';
import { VITE_DEV_PIN } from '../repo/deps-vite-check.ts';
import { runConsumerOrThrow, walkPackedDeclarations } from './consumer-packaged-shared.ts';

/** Inputs owned by the entry: the scratch trees and the three packed tarballs. */
export interface PackedElementCompileInput {
  author: string;
  consumer: string;
  elementTarball: string;
  compilerTarball: string;
  protocolTarball: string;
}

/** The packed declaration walk the entry reprints in its closing verdict. */
export interface PackedElementCompileResult {
  declarationWalk: ReturnType<typeof walkPackedDeclarations>;
}

/** See the file header; runs the packed-compile legs in their original order. */
export async function runPackedElementCompileLegs(
  input: PackedElementCompileInput,
): Promise<PackedElementCompileResult> {
  const { author, consumer, elementTarball, compilerTarball, protocolTarball } = input;
  await writeFile(
    join(author, 'package.json'),
    JSON.stringify({
      name: 'oe-standalone-author-proof',
      version: '1.0.0',
      private: true,
      type: 'module',
      dependencies: {
        '@openelement/element': `file:${elementTarball}`,
        // The compiler split (#1557): the standalone vite plugin entry lives in
        // the compiler package, so the authoring proof installs both tarballs.
        '@openelement/compiler': `file:${compilerTarball}`,
        // element's own transitive workspace pin — declared directly so npm
        // dedupe resolves it from the local tarball pre-publish.
        '@openelement/protocol': `file:${protocolTarball}`,
      },
      devDependencies: {
        vite: VITE_DEV_PIN,
      },
    }),
  );
  await writeFile(
    join(author, 'counter.tsx'),
    `import { signal } from '@openelement/element';

function defineIslandConfig<T>(config: T): T { return config; }
export const openElement = defineIslandConfig({ tag: 'proof-counter', hydrate: 'only', root: 'shadow' });

export default function Counter() {
  const count = signal(0);
  return <button title={count.value} onClick={() => { count.value = count.value + 1; }}>Count: {count.value}</button>;
}
`,
  );
  await writeFile(
    join(author, 'register.js'),
    `import Counter from './counter.tsx'; customElements.define('proof-counter',Counter);`,
  );
  await writeFile(
    join(author, 'vite.config.js'),
    `import {element} from '@openelement/compiler/vite';
export default {plugins:[element({generatedElementSite:(id)=>id==='counter.tsx'?{tag:'proof-counter',root:'shadow'}:null}), {name:'proof-module-boundary',generateBundle(){for(const id of this.getModuleIds()){if(/compiler|router\\/src\\/(?:vite|cli)|node:/.test(id))this.error('Browser tooling leak: '+id)}}}],build:{sourcemap:true,lib:{entry:'register.js',formats:['es'],fileName:'counter'}}};`,
  );
  await runConsumerOrThrow(
    'npm',
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--fetch-retries=1',
      '--fetch-timeout=30000',
    ],
    author,
  );
  assert(
    !(await stat(join(author, 'node_modules/@openelement/router')).then(
      () => true,
      () => false,
    )),
    'Router must not be installed',
  );
  await runConsumerOrThrow('node', ['node_modules/vite/bin/vite.js', 'build'], author);
  // Follow local and external declaration edges from the browser entry through
  // the shared packed-declaration walker, rather than rejecting separate
  // supported tooling declarations elsewhere in the package: every specifier
  // is leak-scanned and every type-bearing edge must resolve to a packed
  // declaration (side-effect-only imports carry no type surface and stay out
  // of the resolution walk, exactly as in the router/ui legs).
  const declarationWalk = walkPackedDeclarations({
    entries: [join(author, 'node_modules/@openelement/element/src/index.d.ts')],
  });
  if (declarationWalk.problems.length > 0) {
    throw new Error(
      `Packed element declaration graph violations:\n${declarationWalk.problems.join('\n')}`,
    );
  }
  const map = JSON.parse(await readFile(join(author, 'dist/counter.js.map'), 'utf8'));
  assert(
    map.sources.some((s: string) => s.endsWith('counter.tsx')),
    'authored source map must survive',
  );
  const js = await readFile(join(author, 'dist/counter.js'), 'utf8');
  assert(
    ts
      .preProcessFile(js)
      .importedFiles.every(
        ({ fileName }) => !/workspace:|@openelement\/router\/(?:vite|cli)|^node:/.test(fileName),
      ),
    'compiled browser artifact boundary',
  );
  await writeFile(join(consumer, 'counter.js'), js);
  await writeFile(
    join(consumer, 'index.html'),
    '<!doctype html><proof-counter></proof-counter><script type="module" src="/counter.js"></script>',
  );

  // ---- M09-1b: a second packed generated Native Custom Element consumer ----
  //
  // This leg proves the generated page-component path end to end on the SAME
  // installed tarballs: the
  // packed compiler's generated-element lane emits the CE tail for an
  // island-shaped module, the emitted module's
  // `@openelement/element/internal/compiled/generated-element/shell` specifier
  // resolves to the packed shell, and the class registers and upgrades in a
  // browser. No router is installed: the site fact is the host capability the
  // compiler plugin accepts, and the island policy statement carries the
  // statement shape the lane admits (the router-hosted form is pinned by
  // `packages/router/__tests__/generated-element-site.test.ts`).
  await writeFile(
    join(author, 'profile.tsx'),
    `// The island policy statement the generated lane admits. This project has no
// router, so the factory is local; the lane checks the statement shape
// (\`export const openElement = defineIslandConfig({ ... })\`), not the binding.
function defineIslandConfig(config) { return config; }
export const openElement = defineIslandConfig({ tag: 'proof-profile', hydrate: 'only', root: 'light' });

export default function ProofProfile() {
  return <article id="proof-profile">generated native element</article>;
}
`,
  );
  await writeFile(
    join(author, 'register-generated.js'),
    `import ProofProfile from './profile.tsx'; customElements.define('proof-profile', ProofProfile);`,
  );
  await writeFile(
    join(author, 'vite.generated.config.js'),
    `import {element} from '@openelement/compiler/vite';
export default {
  plugins: [
    element({
      generatedElementSite: (moduleId) =>
        moduleId === 'profile.tsx' ? { tag: 'proof-profile', root: 'light' } : null,
    }),
    {name:'proof-generated-module-boundary',generateBundle(){for(const id of this.getModuleIds()){if(/compiler|router\\/src\\/(?:vite|cli)|node:/.test(id))this.error('Browser tooling leak: '+id)}}},
  ],
  build:{sourcemap:true,lib:{entry:'register-generated.js',formats:['es'],fileName:'generated'}},
};`,
  );
  await runConsumerOrThrow(
    'node',
    ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.generated.config.js'],
    author,
  );
  const packedShell = join(
    author,
    'node_modules/@openelement/element/src/internal/compiled/generated-element/shell.js',
  );
  assert(
    await stat(packedShell).then(
      () => true,
      () => false,
    ),
    'the packed Element tarball must ship the generated-element shell',
  );
  const generatedJs = await readFile(join(author, 'dist/generated.js'), 'utf8');
  assert(
    ts
      .preProcessFile(generatedJs)
      .importedFiles.every(
        ({ fileName }) =>
          !/workspace:|@openelement\/(?:router|compiler)\/(?:vite|cli)|^node:/.test(fileName),
      ),
    'generated browser artifact boundary',
  );
  await writeFile(join(consumer, 'generated.js'), generatedJs);
  await writeFile(
    join(consumer, 'generated.html'),
    '<!doctype html><proof-profile></proof-profile><script type="module" src="/generated.js"></script>',
  );

  return { declarationWalk };
}
