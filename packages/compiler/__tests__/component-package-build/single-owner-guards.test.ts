/**
 * S4-04 — component-package-build single ownership.
 *
 * Two duplications lived in `component-package-build/`:
 *
 * 1. TWO source-field allowlists: the authored-input facts (explicit
 *    `description`/`license`/… reads in `source-manifest.ts`) and the generated
 *    publish `package.json` (`PASS_THROUGH_FIELDS` in `publish-manifest.ts`)
 *    were the same nine-field set written twice, so a field could be read by
 *    one half and dropped by the other.
 * 2. ONE invariant implemented twice: "a published component module ships its
 *    declaration" was checked by the builder (`build.ts`, before writing) AND
 *    by the staged-tree guard (`validateStagedPackage`, after writing).
 *
 * Now `SOURCE_PACKAGE_FIELDS` in `publish-manifest.ts` is the ONE allowlist
 * (`readSourceInput` derives its facts through `pickSourcePackageFacts`, and
 * `assemblePublishedPackageJson` iterates the same list), and the staged-tree
 * guard is the ONE declaration-shipping owner.
 *
 * This suite pins the ownership structurally and both contracts behaviourally.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, describe, expect, test } from 'vitest';
import { buildComponentPackage } from '../../src/package.ts';
import {
  COMPONENT_PACKAGE_BUILD_DIAGNOSTIC,
  type ComponentPackageBuildDiagnosticCode,
} from '../../src/package.ts';
import {
  SOURCE_PACKAGE_FIELDS,
  pickSourcePackageFacts,
  validateStagedPackage,
  type PublishedModule,
} from '../../src/internal/compiler/component-package-build/publish-manifest.ts';
import {
  cleanupLibraries,
  createLibrary,
  defaultLibraryFiles,
  expectBuildError,
  type LibraryFile,
} from './testlib.ts';

afterAll(() => cleanupLibraries());

const SOURCE_DIR = new URL('../../src/internal/compiler/component-package-build/', import.meta.url);

function readSource(name: string): string {
  return readFileSync(new URL(name, SOURCE_DIR), 'utf8');
}

function sourceFiles(): string[] {
  return readdirSync(SOURCE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => entry.name)
    .sort();
}

/** The nine carried fields as an authored `package.json` would spell them. */
const CARRIED_VALUES: Record<string, unknown> = {
  description: 'unit-test component package',
  license: 'MIT',
  repository: { type: 'git', url: 'https://example.test/leaf-kit.git' },
  homepage: 'https://example.test/leaf-kit',
  author: { name: 'Test Author' },
  keywords: ['openelement', 'component'],
  engines: { node: '>=24' },
};

/** The published module records the guard consumes, reconstructed from the result. */
function publishedModules(built: ReturnType<typeof buildComponentPackage>): PublishedModule[] {
  const packageName = String(built.packageJson['name']);
  return built.modules.map((module) => {
    const stem = module.subpath === '.' ? 'index' : module.subpath.slice(2);
    return {
      moduleSpecifier: module.subpath === '.' ? packageName : `${packageName}/${stem}`,
      exportKey: module.subpath,
      distModulePath: `dist/${stem}.js`,
      distDeclarationPath: `dist/${stem}.d.ts`,
    };
  });
}

describe('S4-04: ONE source-field allowlist', () => {
  test('exactly one source declares the carried field list', () => {
    const sources = sourceFiles();
    // `pickSourcePackageFacts`/`SOURCE_PACKAGE_FIELDS` are declared in exactly
    // one module; the retired `PASS_THROUGH_FIELDS` copy is gone.
    const declaring = sources.filter((file) =>
      readSource(file).includes('export const SOURCE_PACKAGE_FIELDS'),
    );
    expect(declaring).toEqual(['publish-manifest.ts']);
    expect(sources.filter((file) => readSource(file).includes('PASS_THROUGH_FIELDS'))).toEqual([]);

    // A per-field authored read cannot re-introduce the second list: the only
    // module that names a carried field literally is the allowlist owner.
    const carryingLiterals = sources.filter((file) => {
      const text = readSource(file);
      return /'description'|'homepage'|'keywords'|'engines'/.test(text);
    });
    expect(carryingLiterals).toEqual(['publish-manifest.ts']);

    // The authored-input half derives from the owner.
    const sourceManifest = readSource('source-manifest.ts');
    expect(sourceManifest).toContain('import { pickSourcePackageFacts, type SourcePackageFacts }');
    expect(sourceManifest).toContain('pickSourcePackageFacts(record, { name, version })');
    expect(sourceManifest).not.toContain("record['description']");
  });

  test('the picker copies the allowlist in order and omits absent fields', () => {
    const record = { name: 'raw-name', version: '0.0.0', ...CARRIED_VALUES, private: true };
    const facts = pickSourcePackageFacts(record, { name: '@acme/kit', version: '1.2.3' });
    expect(facts).toEqual({ name: '@acme/kit', version: '1.2.3', ...CARRIED_VALUES });
    // Order is the allowlist order, not the authored JSON order/insertion order.
    expect(Object.keys(facts)).toEqual([
      'name',
      'version',
      ...SOURCE_PACKAGE_FIELDS.filter((field) => field !== 'name' && field !== 'version'),
    ]);
    // Absent carried fields stay absent instead of being invented.
    expect(Object.keys(pickSourcePackageFacts({}, { name: 'a', version: '1' }))).toEqual([
      'name',
      'version',
    ]);
  });

  test('the generated publish manifest carries exactly the allowlisted fields', () => {
    const authored = JSON.stringify(
      {
        name: '@acme/carried-kit',
        version: '2.0.0',
        private: true,
        type: 'module',
        scripts: { build: 'false' },
        devDependencies: { typescript: '0.0.0' },
        customField: 'must-not-leak',
        exports: { './leaf': './src/leaf.tsx' },
        ...CARRIED_VALUES,
      },
      null,
      2,
    );
    const files: LibraryFile[] = [
      { path: 'package.json', content: authored },
      {
        path: 'src/leaf.tsx',
        content: `import './leaf.css';

export interface LeafProps {
  readonly label: string;
}
export function Leaf(props: LeafProps) {
  return <p class='leaf'>{props.label}</p>;
}
`,
      },
      { path: 'src/leaf.css', content: '.leaf {\n  color: #123456;\n}\n' },
    ];
    const library = createLibrary(files);
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    for (const [field, value] of Object.entries(CARRIED_VALUES)) {
      expect(built.packageJson[field], field).toEqual(value);
    }
    // Not-allowlisted authored fields never leak.
    expect(built.packageJson['private']).toBeUndefined();
    expect(built.packageJson['scripts']).toBeUndefined();
    expect(built.packageJson['devDependencies']).toBeUndefined();
    expect(built.packageJson['customField']).toBeUndefined();
    // The generated identity wins over anything the authored manifest said.
    expect(built.packageJson['name']).toBe('@acme/carried-kit');
    expect(built.packageJson['version']).toBe('2.0.0');
  });
});

describe('S4-04: ONE declaration-shipping invariant (the staged-tree guard)', () => {
  test('the builder no longer implements the declaration-shipping check', () => {
    const build = readSource('build.ts');
    expect(build).not.toContain('declarationPaths');
    expect(build).not.toContain('COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.DECLARATION_FAILED');

    // The one check is in the staged-tree guard: a manifest row's declaration
    // path must be part of the staged file set.
    const guard = readSource('publish-manifest.ts');
    expect(guard.match(/fileSet\.has\(module\.distDeclarationPath\)/g)).toHaveLength(1);
    // The code itself stays the declaration emitter's failure (typecheck).
    const emitter = readSource('declarations.ts');
    expect(emitter).toContain('COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.DECLARATION_FAILED');
    const codes: ComponentPackageBuildDiagnosticCode[] = Object.values(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC,
    );
    expect(codes).toContain('OE_COMPONENT_PACKAGE_BUILD_DECLARATION_FAILED');
  });

  test('the guard fails closed when a published module has no shipped declaration', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const modules = publishedModules(built).map((module) =>
      module.exportKey === './leaf'
        ? { ...module, distDeclarationPath: 'dist/leaf.ghost.d.ts' }
        : module,
    );
    expectBuildError(
      () =>
        validateStagedPackage({
          root: library.root,
          stagedRoot: built.packageRoot,
          packageJson: built.packageJson,
          manifest: built.componentManifest,
          runtimeVersion: built.componentManifest.runtime.version,
          modules,
          files: built.files,
          rootMetadataFiles: [],
        }),
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
    );
  });
});
