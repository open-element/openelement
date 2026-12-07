/**
 * consumer-packaged-element-compile-legs.ts — the author/Vite-compile and
 * generated-CE legs of the packed-Element consumer proof
 * (tools/release/consumer-packaged-element.ts).
 *
 * One scratch author project installed from the packed tarballs only: the
 * standalone Vite example compiles through the packed compiler's plugin, its
 * production output is staged in the plain-HTML consumer tree, the packed
 * declaration graph is walked, and the generated Native Custom Element
 * registers and upgrades from plain HTML.
 */

import { strict as assert } from 'node:assert/strict';
import { cp, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

/** Production asset names and the packed declaration-walk verdict. */
export interface PackedElementCompileResult {
  counterAssets: string[];
  declarationWalk: ReturnType<typeof walkPackedDeclarations>;
}

/** See the file header; runs the packed-compile legs in their original order. */
export async function runPackedElementCompileLegs(
  input: PackedElementCompileInput,
): Promise<PackedElementCompileResult> {
  const { author, consumer, elementTarball, compilerTarball, protocolTarball } = input;
  const example = fileURLToPath(new URL('../../examples/standalone-vite/', import.meta.url));
  await cp(example, author, {
    recursive: true,
    filter: (source) => !['node_modules', 'dist', 'package-lock.json'].includes(basename(source)),
  });

  const manifestPath = join(author, 'package.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.devDependencies.vite, VITE_DEV_PIN, 'standalone example Vite pin');
  manifest.dependencies['@openelement/element'] = `file:${elementTarball}`;
  manifest.devDependencies['@openelement/compiler'] = `file:${compilerTarball}`;
  // Element and Compiler's transitive pin must resolve to the candidate before publish.
  manifest.dependencies['@openelement/protocol'] = `file:${protocolTarball}`;
  await writeFile(manifestPath, JSON.stringify(manifest));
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
  // Vite loads the copied example config. The qualification adds graph
  // inspection and source maps without introducing test plugins in the example.
  await writeFile(
    join(author, 'build-packed-counter.js'),
    `import { build } from 'vite';

await build({
  build: { sourcemap: true },
  plugins: [{
    name: 'proof-module-boundary',
    generateBundle() {
      for (const id of this.getModuleIds()) {
        if (/compiler|router\\/src\\/(?:vite|cli)|node:/.test(id)) this.error('Browser tooling leak: ' + id);
      }
    },
  }],
});`,
  );
  await runConsumerOrThrow('node', ['build-packed-counter.js'], author);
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
  const dist = join(author, 'dist');
  const assets = join(dist, 'assets');
  const counterAssets = await readdir(assets);
  let hasAuthoredSource = false;
  for (const file of counterAssets.filter((name) => name.endsWith('.js'))) {
    const js = await readFile(join(assets, file), 'utf8');
    assert(
      ts
        .preProcessFile(js)
        .importedFiles.every(
          ({ fileName }) =>
            !/workspace:|@openelement\/(?:router|compiler)\/(?:vite|cli)|^node:/.test(fileName),
        ),
      'compiled browser artifact boundary',
    );
    const map = JSON.parse(await readFile(join(assets, `${file}.map`), 'utf8'));
    hasAuthoredSource ||= map.sources.some((source: string) => source.endsWith('/counter.tsx'));
  }
  assert(hasAuthoredSource, 'authored source map must survive');
  await cp(dist, consumer, { recursive: true });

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

  return { counterAssets, declarationWalk };
}
