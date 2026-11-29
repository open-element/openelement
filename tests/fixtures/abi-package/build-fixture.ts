/**
 * C2 staging: build the fixture component package `@acme/leaf-kit` from its
 * authored recipe modules, with the branch compiler lane, and pack its tarball.
 *
 * This is FIXTURE-LOCAL staging (ADR-0186 risk R4: no in-tree publishing
 * pipeline for recipe packages exists yet; C5 owes the single-writer tool).
 * The rule it does implement is the normative one: the `componentManifest` is
 * GENERATED from the compiler's own return values — `components[].entryName`
 * and `classCandidates` — never hand-typed per component, and the three phase
 * facts are asserted against the emitted entry rather than assumed.
 *
 * Published form (what the tarball contains):
 *
 *   package.json          exports ./leaf, ./badge, ./leaf.css, ./badge.css,
 *                         ./manifest (types + compiled JS), files: dist, styles
 *   dist/leaf.js          the compiled recipe module (content-only, frozen entry)
 *   dist/leaf.d.ts        the published declarations
 *   dist/manifest.js      COMPILED JS exporting `componentManifest`
 *   dist/manifest.d.ts    the manifest declaration
 *   styles/leaf.css       the declared sheet (must ship; the host resolves it)
 *
 * No `.tsx` ships in the tarball.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../../packages/compiler/src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import {
  COMPONENT_ABI_VERSION,
  COMPONENT_MANIFEST_SCHEMA_VERSION,
} from '../../../packages/protocol/src/manifest.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(FIXTURE_DIR, '../../..');

/** One authored recipe module -> one published component row. */
interface FixtureComponent {
  /** Authored source, package-relative. */
  readonly sourceFile: string;
  /** The named function-component export / frozen component name. */
  readonly exportName: string;
  /** Published `./manifest` component row `module` subpath (package-relative). */
  readonly moduleSubpath: string;
  /** Declared, package-relative sheet specifiers. */
  readonly styles: readonly string[];
  /** Hand-authored published declaration file, package-relative. */
  readonly declarationFile: string;
}

const PACKAGE_NAME = '@acme/leaf-kit';
const PACKAGE_VERSION = '1.0.0';
const ELEMENT_PACKAGE_JSON = join(REPO_ROOT, 'packages/element/package.json');
const PHASES = ['mount', 'claim', 'ssr'] as const;

const COMPONENTS: readonly FixtureComponent[] = [
  {
    sourceFile: 'src/leaf.tsx',
    exportName: 'Leaf',
    moduleSubpath: 'leaf',
    styles: ['./styles/leaf.css'],
    declarationFile: 'declarations/leaf.d.ts',
  },
  {
    sourceFile: 'src/badge.tsx',
    exportName: 'Badge',
    moduleSubpath: 'badge',
    styles: ['./styles/badge.css'],
    declarationFile: 'declarations/badge.d.ts',
  },
];

export interface StagedFixturePackage {
  readonly packageRoot: string;
  readonly tarball: string;
  readonly tarballSha256: string;
  readonly tarballFiles: readonly string[];
  readonly manifest: {
    readonly schemaVersion: number;
    readonly abiVersion: number;
    readonly packageName: string;
    readonly packageVersion: string;
    readonly runtime: { readonly package: string; readonly version: string };
    readonly components: ReadonlyArray<{
      readonly module: string;
      readonly export: string;
      readonly entry: string;
      readonly phases: readonly string[];
      readonly source: string;
      readonly styles: readonly string[];
      readonly classCandidates: readonly string[];
    }>;
  };
}

function readJson(file: string): { version: string } {
  return JSON.parse(readFileSync(file, 'utf8')) as { version: string };
}

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/** Assert the compiled artifact really carries the facts copied into metadata. */
function assertEntryFacts(code: string, entryName: string, label: string): void {
  const entryHeader = `export const ${entryName} = Object.freeze({`;
  if (!code.includes(entryHeader)) {
    throw new Error(`${label}: the compiled module does not export the frozen entry ${entryName}`);
  }
  for (const phase of PHASES) {
    if (!code.includes(`  ${phase}:`)) {
      throw new Error(`${label}: the compiled entry ${entryName} does not expose phase "${phase}"`);
    }
  }
  if (!code.includes('from "@openelement/element/internal/compiled/leaf-runtime"')) {
    throw new Error(`${label}: the compiled module does not import the closed leaf runtime`);
  }
  for (const forbidden of [
    'internal/compiled/generated-element/shell',
    '__oeElementDescriptor',
    'export default',
    'customElements.define',
  ]) {
    if (code.includes(forbidden)) {
      throw new Error(`${label}: content-only invariant broken (found ${forbidden})`);
    }
  }
}

function tarballFiles(tarball: string): string[] {
  const listing = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' });
  return listing
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => line.replace(/^package\//, ''))
    .filter((line) => !line.endsWith('/'));
}

/**
 * Stage the fixture package under `outputDir` and pack its tarball there.
 * Deterministic outputs for one compiler input: metadata rows are derived from
 * the compile result, not from authored constants.
 */
export function buildFixturePackage(outputDir: string): StagedFixturePackage {
  const packageRoot = join(outputDir, 'leaf-kit');
  rmSync(packageRoot, { recursive: true, force: true });
  mkdirSync(join(packageRoot, 'dist'), { recursive: true });
  mkdirSync(join(packageRoot, 'styles'), { recursive: true });

  const elementVersion = readJson(ELEMENT_PACKAGE_JSON).version;
  const rows: Array<StagedFixturePackage['manifest']['components'][number]> = [];
  for (const component of COMPONENTS) {
    const label = `${PACKAGE_NAME}#${component.exportName}`;
    const source = readFileSync(join(FIXTURE_DIR, 'leaf-kit', component.sourceFile), 'utf8');
    const compiled = compileGeneratedRecipeModuleIfAdmitted(source, component.sourceFile, {
      recipeModule: { components: [component.exportName] },
    });
    if (compiled === null) {
      throw new Error(`${label}: the recipe lane did not compile the fixture source`);
    }
    if (compiled.components.length !== 1) {
      throw new Error(`${label}: expected exactly one admitted component`);
    }
    const [admitted] = compiled.components;
    if (admitted === undefined || admitted.name !== component.exportName) {
      throw new Error(`${label}: the recipe lane admitted a different component`);
    }
    assertEntryFacts(compiled.code, admitted.entryName, label);
    const moduleFile = component.moduleSubpath;
    writeFileSync(join(packageRoot, 'dist', `${moduleFile}.js`), `${compiled.code}\n`, 'utf8');
    writeFileSync(
      join(packageRoot, 'dist', `${moduleFile}.d.ts`),
      readFileSync(join(FIXTURE_DIR, 'leaf-kit', component.declarationFile), 'utf8'),
      'utf8',
    );
    rows.push({
      module: `${PACKAGE_NAME}/${component.moduleSubpath}`,
      export: component.exportName,
      entry: admitted.entryName,
      phases: [...PHASES],
      source: `${component.sourceFile}#${component.exportName}`,
      styles: [...component.styles],
      classCandidates: [...compiled.classCandidates],
    });
  }
  // The declared sheets ship inside the package (the host resolves them against
  // the installed package root).
  for (const component of COMPONENTS) {
    for (const style of component.styles) {
      const relativeStyle = style.replace(/^\.\//, '');
      writeFileSync(
        join(packageRoot, relativeStyle),
        readFileSync(join(FIXTURE_DIR, 'leaf-kit', relativeStyle), 'utf8'),
        'utf8',
      );
    }
  }

  const manifest: StagedFixturePackage['manifest'] = {
    schemaVersion: COMPONENT_MANIFEST_SCHEMA_VERSION,
    abiVersion: COMPONENT_ABI_VERSION,
    packageName: PACKAGE_NAME,
    packageVersion: PACKAGE_VERSION,
    runtime: { package: '@openelement/element', version: elementVersion },
    components: rows,
  };
  // The published form is COMPILED JS (node cannot strip types under
  // node_modules); the document is a literal generated from the rows above.
  writeFileSync(
    join(packageRoot, 'dist/manifest.js'),
    `// <generated by the C2 fixture package build; do not edit>\n` +
      `export const componentManifest = ${JSON.stringify(manifest, null, 2)};\n`,
    'utf8',
  );
  writeFileSync(
    join(packageRoot, 'dist/manifest.d.ts'),
    "import type { ComponentManifest } from '@openelement/protocol/manifest';\n\n" +
      'export declare const componentManifest: ComponentManifest;\n',
    'utf8',
  );
  const pkg = {
    name: PACKAGE_NAME,
    version: PACKAGE_VERSION,
    description: 'C2 fixture: a precompiled OpenElement component package',
    type: 'module',
    license: 'MIT',
    exports: {
      './leaf': { types: './dist/leaf.d.ts', default: './dist/leaf.js' },
      './badge': { types: './dist/badge.d.ts', default: './dist/badge.js' },
      './manifest': { types: './dist/manifest.d.ts', default: './dist/manifest.js' },
      './leaf.css': './styles/leaf.css',
      './badge.css': './styles/badge.css',
    },
    files: ['dist', 'styles'],
    peerDependencies: { '@openelement/element': elementVersion },
  };
  writeFileSync(join(packageRoot, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');

  execFileSync('npm', ['pack', '--pack-destination', outputDir], {
    cwd: packageRoot,
    stdio: 'pipe',
  });
  const tarball = join(
    outputDir,
    `${PACKAGE_NAME.replace('@', '').replace('/', '-')}-${PACKAGE_VERSION}.tgz`,
  );
  const files = tarballFiles(tarball);
  if (
    files.some((file) => file.endsWith('.tsx') || (file.endsWith('.ts') && !file.endsWith('.d.ts')))
  ) {
    throw new Error(`the fixture tarball ships raw TypeScript: ${files.join(', ')}`);
  }
  for (const required of [
    'dist/leaf.js',
    'dist/leaf.d.ts',
    'dist/badge.js',
    'dist/badge.d.ts',
    'dist/manifest.js',
    'dist/manifest.d.ts',
    'styles/leaf.css',
    'styles/badge.css',
    'package.json',
  ]) {
    if (!files.includes(required)) throw new Error(`the fixture tarball misses ${required}`);
  }
  return {
    packageRoot,
    tarball,
    tarballSha256: sha256(tarball),
    tarballFiles: files,
    manifest,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const outputDir = resolve(process.argv[2] ?? join(FIXTURE_DIR, '.staged'));
  mkdirSync(outputDir, { recursive: true });
  const staged = buildFixturePackage(outputDir);
  console.log(
    `PASS fixture package — ${staged.manifest.components.length} component rows, ` +
      `${staged.tarballFiles.length} tarball entries, sha256 ${staged.tarballSha256}`,
  );
  console.log(staged.tarball);
}
