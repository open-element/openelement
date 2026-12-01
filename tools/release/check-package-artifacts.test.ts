// esm-boundary:scanner — this file scans for CJS constructs, so it names them.
// The exemption requires this marker to be the FIRST code line of the file
// (check-esm-boundary.ts firstCodeLine), so it stays above every import.
import { expect, test } from 'vitest';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type ArtifactViolation,
  cssExportSubpaths,
  findCustomElementsManifestViolations,
  findPublishSurfaceViolations,
  findTemplateScriptViolations,
  scanExtractedPackage,
} from './check-package-artifacts-scans.ts';

async function withPackage(
  packageName: string,
  files: Record<string, string>,
  fn: (root: string) => void | Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'openelement-artifact-test-'));
  try {
    await writeFile(
      `${root}/package.json`,
      JSON.stringify(
        { name: packageName, type: 'module', exports: { '.': './index.js' } },
        null,
        2,
      ),
    );
    for (const [path, content] of Object.entries(files)) {
      const fullPath = `${root}/${path}`;
      await mkdir(fullPath.slice(0, fullPath.lastIndexOf('/')), {
        recursive: true,
      });
      await writeFile(fullPath, content);
    }
    await fn(root);
  } finally {
    await rm(root, { recursive: true });
  }
}

test('package artifacts: ui ships the tracked CEM byte-for-byte', async () => {
  const expected = '{"schemaVersion":"2.1.0","modules":[]}\n';
  await withPackage('@openelement/ui', { 'custom-elements.json': expected }, async (root) => {
    const tracked = join(root, 'tracked-custom-elements.json');
    await writeFile(tracked, expected);
    expect(findCustomElementsManifestViolations('@openelement/ui', root, tracked)).toEqual([]);
    // Other packages publish no CEM, so the rule stays exempt for them.
    expect(findCustomElementsManifestViolations('@openelement/element', root, tracked)).toEqual([]);

    await writeFile(join(root, 'custom-elements.json'), `${expected} `);
    const stale = findCustomElementsManifestViolations('@openelement/ui', root, tracked);
    expect(stale.length).toEqual(1);
    expect(stale[0].message).toContain('stale');
  });

  await withPackage('@openelement/ui', {}, (root) => {
    const tracked = join(root, 'tracked-custom-elements.json');
    writeFileSync(tracked, '{}');
    const missing = findCustomElementsManifestViolations('@openelement/ui', root, tracked);
    expect(missing.length).toEqual(1);
    expect(missing[0].message).toContain('missing');
  });
});

test('package artifacts: accepts ESM runtime package with Web APIs', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': `
        export function makeRequest(url) {
          const controller = new AbortController();
          return fetch(new URL(url), { signal: controller.signal });
        }
      `,
    },
    (root) => {
      const result = scanExtractedPackage('@openelement/element', root);
      expect(result.violations).toEqual([]);
    },
  );
});

test('package artifacts: rejects CJS and host APIs in runtime-free packages', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': `
        import process from 'node:process';
        const fs = require('node:fs');
        export const value = process.env.OPEN_ELEMENT;
      `,
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/element', root).violations.map(
        (v) => v.message,
      );
      expect(messages.includes('node:* import')).toBeTruthy();
      expect(messages.includes('CommonJS require()')).toBeTruthy();
      expect(messages.includes('Node process global')).toBeTruthy();
    },
  );
});

test('package artifacts: bars Node APIs and the retired host API in packed ui modules', async () => {
  await withPackage(
    '@openelement/ui',
    {
      'src/open-button.js': `
        import process from 'node:process';
        export const cwd = process.cwd();
        export const read = Deno.readTextFile;
      `,
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/ui', root).violations.map(
        (v) => v.message,
      );
      expect(messages.includes('node:* import')).toBeTruthy();
      expect(messages.includes('Node process global')).toBeTruthy();
      expect(messages.includes('retired host API')).toBeTruthy();
    },
  );
});

test('package artifacts: create CLI is node-hosted, so it bars the retired host API', async () => {
  // The create CLI runs on node:*, so its packed artifact bars the retired
  // host's API surface only (the runtime-free trio bars the Node surface as
  // well).
  await withPackage(
    '@openelement/create',
    {
      'src/cli.js': `
        import { join } from 'node:path';
        export const cwd = process.cwd();
        export const target = Deno.cwd();
        console.log(join(cwd, target));
      `,
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/create', root).violations.map(
        (v) => v.message,
      );
      expect(!messages.includes('node:* import')).toBeTruthy();
      expect(!messages.includes('Node process global')).toBeTruthy();
      expect(messages.includes('retired host API')).toBeTruthy();
    },
  );
});

test('package artifacts: allows documented host API escape hatches', async () => {
  await withPackage(
    '@openelement/router',
    {
      'README.md': 'router',
      LICENSE: 'MIT',
      'build-tool.js': `
        // retired-host-api-free:ignore build-time plugin
        import process from 'node:process';
        export const cwd = process.cwd();
      `,
    },
    (root) => {
      const result = scanExtractedPackage('@openelement/router', root);
      expect(result.violations).toEqual([]);
    },
  );
});

test('package artifacts: rejects a non-leading host API escape directive', async () => {
  await withPackage(
    '@openelement/router',
    {
      'README.md': 'router',
      LICENSE: 'MIT',
      'build-tool.js': `
        import process from 'node:process';
        // retired-host-api-free:ignore build-time plugin
        export const cwd = process.cwd();
      `,
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/router', root).violations.map(
        (v) => v.message,
      );
      expect(messages.includes('node:* import')).toBeTruthy();
      expect(messages.includes('Node process global')).toBeTruthy();
    },
  );
});

test('package artifacts: rejects missing module type and CJS entry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'openelement-artifact-test-'));
  try {
    await writeFile(
      `${root}/package.json`,
      JSON.stringify({ name: '@openelement/element', main: './index.cjs' }, null, 2),
    );
    await writeFile(`${root}/index.cjs`, 'module.exports = {};');

    const messages = scanExtractedPackage('@openelement/element', root).violations.map(
      (v) => v.message,
    );
    expect(messages.includes('package.json must declare "type": "module"')).toBeTruthy();
    expect(messages.includes('package.json main must not point at a CommonJS entry')).toBeTruthy();
    expect(messages.includes('package.json must expose an exports map')).toBeTruthy();
    expect(messages.includes('CommonJS .cjs artifact is not allowed')).toBeTruthy();
    expect(messages.includes('CommonJS module.exports')).toBeTruthy();
  } finally {
    await rm(root, { recursive: true });
  }
});

test('package artifacts: router host tooling paths bypass the host API scan', async () => {
  await withPackage(
    '@openelement/router',
    {
      'README.md': 'router',
      LICENSE: 'MIT',
      'index.js': 'export {};',
      'src/cli/build.js': `import process from 'node:process';\nexport const cwd = process.cwd();`,
      'src/vite/plugin.js': `import { createServer } from 'node:http';\nexport { createServer };`,
      // The vite-internal codegen tree is build host tooling like the plugin
      // tree — the runtime-face carve-out must stay scoped to server-runtime
      // and protocol, not swallow all of src/vite/internal/.
      'src/vite/internal/ssg/entry-codegen.js': `import { createServer } from 'node:http';\nexport { createServer };`,
      'src/nitro-mount.js': `import process from 'node:process';\nexport const env = process.env;`,
    },
    (root) => {
      expect(scanExtractedPackage('@openelement/router', root).violations).toEqual([]);
    },
  );
});

test('package artifacts: router server-runtime and protocol paths fail closed on host APIs', async () => {
  // ./server-runtime is the request-time runtime the generated entries import
  // (packages/router/package.json exports + server-runtime/mod.ts), and the
  // shared protocol vocabulary is pulled into that graph by server-runtime
  // imports — neither may ride the src/vite host-tooling allowlist.
  await withPackage(
    '@openelement/router',
    {
      'README.md': 'router',
      LICENSE: 'MIT',
      'index.js': 'export {};',
      'src/vite/internal/server-runtime/app.js': `import process from 'node:process';\nexport const cwd = process.cwd();`,
      'src/vite/internal/server-runtime/stream.js': `import { join } from 'node:path';\nexport const p = join;`,
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/router', root).violations.map(
        (v) => v.message,
      );
      expect(messages.filter((message) => message === 'node:* import').length).toEqual(2);
      expect(messages.includes('Node process global')).toBeTruthy();
    },
  );
});

test('package artifacts: router runtime paths still fail closed on host APIs', async () => {
  await withPackage(
    '@openelement/router',
    {
      'README.md': 'router',
      LICENSE: 'MIT',
      'src/http.js': `import process from 'node:process';\nexport const cwd = process.cwd();`,
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/router', root).violations.map(
        (v) => v.message,
      );
      expect(messages.includes('node:* import')).toBeTruthy();
      expect(messages.includes('Node process global')).toBeTruthy();
    },
  );
});

test('package artifacts: rejects router tests and fixtures', async () => {
  await withPackage(
    '@openelement/router',
    {
      'README.md': 'adapter',
      LICENSE: 'MIT',
      'index.js': 'export {};',
      'src/__tests__/compile.test.ts': 'test("internal", () => {});',
      'fixtures/project.ts': 'export {};',
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/router', root).violations.map(
        (v) => v.message,
      );
      expect(
        messages.filter(
          (message) => message === 'internal test and fixture files must not be published',
        ).length,
      ).toEqual(2);
    },
  );
});

test('package artifacts: rejects raw TypeScript but permits declarations', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': 'export {};',
      'source.ts': 'export const source = true;',
      'types.d.ts': 'export declare const typed: true;',
    },
    (root) => {
      const violations = scanExtractedPackage('@openelement/element', root).violations;
      expect(violations.some((violation) => violation.path.endsWith('/source.ts'))).toBeTruthy();
      expect(violations.some((violation) => violation.path.endsWith('/types.d.ts'))).toEqual(false);
    },
  );
});

test('package artifacts: rejects undeclared static and dynamic package imports', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': "import 'declared';\nawait import('missing-dynamic');\nexport {};",
      'index.d.ts': "export type T = import('missing-types').T;",
    },
    (root) => {
      const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
      pkg.dependencies = { declared: '1.0.0' };
      writeFileSync(`${root}/package.json`, JSON.stringify(pkg));
      const messages = scanExtractedPackage('@openelement/element', root).violations.map(
        (v) => v.message,
      );
      expect(
        messages.includes(
          "external import 'missing-dynamic' is absent from package dependencies or peers",
        ),
      ).toBeTruthy();
      expect(
        messages.includes(
          "external import 'missing-types' is absent from package dependencies or peers",
        ),
      ).toBeTruthy();
    },
  );
});

test('package artifacts: rejects dead v0.43 residue paths (#1273)', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': 'export {};',
      'src/types.ts': 'export interface ElementDefinition {}',
      'src/internal/core/dom-utils.ts': 'export function clearChildren() {}',
      'src/internal/core/dsd-shadow-root.ts': 'export function hasPopulatedShadowRoot() {}',
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/element', root).violations.map(
        (v) => v.message,
      );
      expect(
        messages.filter((message) => message === 'dead v0.43 residue must not be published (#1273)')
          .length,
      ).toEqual(3);
    },
  );
});

test('package artifacts: rejects dead v0.43 residue paths in the protocol package (#1273, #1557)', async () => {
  await withPackage(
    '@openelement/protocol',
    {
      'index.js': 'export {};',
      'src/vnode.ts': 'export interface VNode {}',
      'src/prop.ts': 'export type PropDecl = never;',
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/protocol', root).violations.map(
        (v) => v.message,
      );
      expect(
        messages.filter((message) => message === 'dead v0.43 residue must not be published (#1273)')
          .length,
      ).toEqual(2);
    },
  );
});

test('package artifacts: rejects legacy hydration markers in packed sources', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': 'export {};',
      'src/internal/protocol/hydration-markers.ts': `
        export const DATA_SSR_PROPS = 'data-ssr-props';
        export const DATA_SIGNAL = 'data-signal';
        export const BRANCH_MARKER_PREFIX = 'oe-branch:';
      `,
    },
    (root) => {
      const messages = scanExtractedPackage('@openelement/element', root).violations.map(
        (v) => v.message,
      );
      expect(
        messages.includes('dead data-ssr-props channel export (#836, removed in 0.44)'),
      ).toBeTruthy();
      expect(messages.includes('legacy marker-based hydration attribute')).toBeTruthy();
      expect(messages.includes('legacy branch/list hydration comment marker')).toBeTruthy();
    },
  );
});

test('package artifacts: marker scan ignores comments and other packages', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': 'export {};',
      'src/migration-note.js': `
        // The removed channel was documented as data-ssr-props; do not re-add.
        export const DATA_OE_LIGHT = 'data-oe-light';
      `,
    },
    (root) => {
      expect(scanExtractedPackage('@openelement/element', root).violations).toEqual([]);
    },
  );
  await withPackage(
    '@openelement/router',
    {
      'README.md': 'router',
      LICENSE: 'MIT',
      'index.js': 'export {};',
      'src/notes.js': `export const marker = 'data-signal';`,
    },
    (root) => {
      expect(scanExtractedPackage('@openelement/router', root).violations).toEqual([]);
    },
  );
});

test('package artifacts: rejects a forbidden legacy src/types.ts path', async () => {
  await withPackage(
    '@openelement/element',
    {
      'index.js': 'export {};\n',
      'src/types.ts': 'export type VNode = { fake: true };\n',
    },
    (root) => {
      const result = scanExtractedPackage('@openelement/element', root);
      expect(
        result.violations.some((violation) => violation.path.endsWith('src/types.ts')),
        `expected a src/types.ts violation, got: ${JSON.stringify(result.violations)}`,
      ).toBeTruthy();
    },
  );
});

test('package artifacts: rejects the dead data-ssr-props channel export', async () => {
  await withPackage(
    '@openelement/element',
    { 'index.js': 'export const DATA_SSR_PROPS = "data-ssr-props";\n' },
    (root) => {
      const result = scanExtractedPackage('@openelement/element', root);
      expect(
        result.violations.some((violation) => violation.message.includes('data-ssr-props')),
        `expected a data-ssr-props violation, got: ${JSON.stringify(result.violations)}`,
      ).toBeTruthy();
    },
  );
});

test('package artifacts: rejects a legacy marker-hydration attribute literal', async () => {
  await withPackage(
    '@openelement/element',
    { 'index.js': 'el.setAttribute("data-signal-x", "1");\n' },
    (root) => {
      const result = scanExtractedPackage('@openelement/element', root);
      expect(
        result.violations.some((violation) => violation.message.includes('marker-based hydration')),
        `expected a marker-hydration violation, got: ${JSON.stringify(result.violations)}`,
      ).toBeTruthy();
    },
  );
});

test('package artifacts: accepts a clean compiled package tree', async () => {
  await withPackage(
    '@openelement/element',
    { 'index.js': 'export const version = 1;\n' },
    (root) => {
      expect(scanExtractedPackage('@openelement/element', root).violations).toEqual([]);
    },
  );
});

async function withExportsPackage(
  packageName: string,
  exports: Record<string, unknown>,
  files: Record<string, string>,
  fn: (root: string) => void | Promise<void>,
): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'openelement-artifact-test-'));
  try {
    await writeFile(
      `${root}/package.json`,
      JSON.stringify({ name: packageName, type: 'module', exports }, null, 2),
    );
    for (const [path, content] of Object.entries(files)) {
      const fullPath = `${root}/${path}`;
      await mkdir(fullPath.slice(0, fullPath.lastIndexOf('/')), {
        recursive: true,
      });
      await writeFile(fullPath, content);
    }
    await fn(root);
  } finally {
    await rm(root, { recursive: true });
  }
}

test('package artifacts: rejects an export without a types condition', async () => {
  await withExportsPackage(
    '@openelement/ui',
    { '.': { import: './src/index.js', default: './src/index.js' } },
    { 'src/index.js': 'export const version = 1;\n' },
    (root) => {
      const result = scanExtractedPackage('@openelement/ui', root);
      expect(
        result.violations.some((violation) =>
          violation.message.includes("export '.' must expose a types condition"),
        ),
        `expected a missing-types violation, got: ${JSON.stringify(result.violations)}`,
      ).toBeTruthy();
    },
  );
});

test('package artifacts: rejects a types target missing from the tarball', async () => {
  await withExportsPackage(
    '@openelement/ui',
    { '.': { types: './src/index.d.ts', import: './src/index.js' } },
    { 'src/index.js': 'export const version = 1;\n' },
    (root) => {
      const result = scanExtractedPackage('@openelement/ui', root);
      expect(
        result.violations.some((violation) =>
          violation.message.includes('is missing from the tarball'),
        ),
        `expected a missing-declaration violation, got: ${JSON.stringify(result.violations)}`,
      ).toBeTruthy();
    },
  );
});

const UI_NOTICE_FIXTURE = '## retired inline token redistribution\n\nNo third-party work.\n';

test('package artifacts: accepts an export with a matching declaration', async () => {
  await withExportsPackage(
    '@openelement/ui',
    { '.': { types: './src/index.d.ts', import: './src/index.js' } },
    {
      'src/index.js': 'export const version = 1;\n',
      'src/index.d.ts': 'export declare const version: number;\n',
      'THIRD_PARTY_NOTICES.md': UI_NOTICE_FIXTURE,
    },
    (root) => {
      expect(scanExtractedPackage('@openelement/ui', root).violations).toEqual([]);
    },
  );
});

test('package artifacts: @openelement/ui must not ship retired upstream token residue', async () => {
  await withExportsPackage(
    '@openelement/ui',
    { '.': { types: './src/index.d.ts', import: './src/index.js' } },
    {
      'src/index.js': 'export const version = 1;\n',
      'src/index.d.ts': 'export declare const version: number;\n',
      'THIRD_PARTY_NOTICES.md': '## open-props 1.7.23\n\nCopyright (c) 2021 Adam Argyle\n',
      'src/legacy.css': '--border-size-1: 1px; /* open-props verbatim */\n',
    },
    (root) => {
      const result = scanExtractedPackage('@openelement/ui', root);
      const paths = result.violations.map((violation) => violation.path);
      expect(
        paths.includes('@openelement/ui/THIRD_PARTY_NOTICES.md') &&
          paths.includes('@openelement/ui/src/legacy.css'),
        `expected residue violations on both files, got: ${JSON.stringify(result.violations)}`,
      ).toBeTruthy();
    },
  );
});

test('package artifacts: rejects non-npm registry inputs in modules and manifests', async () => {
  // One negative proof for both input surfaces: a packaged module may not
  // import a non-npm spelling, and a packed manifest may not declare one in
  // any dependency section. The policy is shared with the pack-time manifest
  // projection (npm-manifest.ts), so the npm-alias and value forms are caught
  // here with the same notion of "non-npm input".
  await withPackage(
    '@openelement/router',
    {
      'src/vite/plugin.js': `import { join } from '@std/path';\nexport const p = join;\n`,
      'src/cli/start.js': `import { existsSync } from 'jsr:@std/fs';\nexport const e = existsSync;\n`,
      'src/index.js': `import { map } from 'npm:@jsr/std__collections@^1.0.0';\nexport const q = map;\n`,
      'src/http.js': `import { join } from 'npm:@std/path@^1.0.0';\nexport const p = join;\n`,
    },
    (root) => {
      const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
      pkg.dependencies = {
        // Legal npm dependencies stay green: ordinary names and ranges are
        // not mistaken for the non-npm spellings below.
        '@hono/vite-dev-server': '^0.25.3',
        '@jsr/std__path': '1.0.0',
        '@std/fs': '1.0.0',
        'jsr-alias': 'jsr:@std/assert@^1.0.0',
        'legacy-jsr-alias': 'npm:@jsr/std__path@1.0.0',
        'legacy-std-alias': 'npm:@std/path@1.0.0',
        'std-value': '@std/path@1.0.0',
      };
      // Peer and optional sections are publication inputs too (the pack-time
      // projection validates them through the same entry).
      pkg.peerDependencies = {
        lit: '^3.3.3',
        '@std/http': '1.0.0',
        'jsr-peer': 'jsr:^1.0.0',
      };
      pkg.optionalDependencies = {
        fsevents: '^2.3.3',
        'jsr-optional': 'npm:@jsr/std__path@1.0.0',
      };
      writeFileSync(`${root}/package.json`, JSON.stringify(pkg));

      const violations = scanExtractedPackage('@openelement/router', root).violations;
      const moduleViolations = violations.filter((violation) => violation.path.endsWith('.js'));
      expect(moduleViolations.map((violation) => violation.path).toSorted()).toEqual([
        '@openelement/router/src/cli/start.js',
        '@openelement/router/src/http.js',
        '@openelement/router/src/index.js',
        '@openelement/router/src/vite/plugin.js',
      ]);
      expect(
        moduleViolations.every((violation) =>
          violation.message.includes('npm is the only public registry'),
        ),
        `non-npm module violations must name npm as the only registry: ${JSON.stringify(violations)}`,
      ).toBeTruthy();

      const manifestViolations = violations.filter(
        (violation) =>
          violation.path === '@openelement/router/package.json' &&
          violation.message.includes('non-npm registry dependency'),
      );
      // Six dependencies, two peer declarations, one optional declaration.
      expect(manifestViolations.length, JSON.stringify(manifestViolations)).toEqual(9);

      // Legal npm entries in every section are not flagged.
      for (const legal of ['@hono/vite-dev-server', 'lit', 'fsevents']) {
        expect(
          manifestViolations.some((violation) => violation.message.includes(`'${legal}'`)),
          `legal npm dependency '${legal}' must not be flagged: ${JSON.stringify(manifestViolations)}`,
        ).toEqual(false);
      }

      // The message names the actual illegal half and form: a JSR-scoped NAME
      // never gets blamed on its ordinary version range.
      const nameViolation = manifestViolations.find((violation) =>
        violation.message.includes("name '@std/fs'"),
      );
      expect(nameViolation?.message).toContain("name form '@std/'");
      expect(nameViolation?.message).not.toContain('value form');
      expect(nameViolation?.message).not.toContain('1.0.0');

      const aliasViolation = manifestViolations.find((violation) =>
        violation.message.includes("'legacy-std-alias'"),
      );
      expect(aliasViolation?.message).toContain("value form 'npm:@std/'");
      expect(aliasViolation?.message).not.toContain('name form');

      const peerViolation = manifestViolations.find((violation) =>
        violation.message.includes("'jsr-peer'"),
      );
      expect(peerViolation?.message).toContain('peerDependencies');
      expect(peerViolation?.message).toContain("value form 'jsr:'");
    },
  );
});

test('package artifacts: css export subpaths feed the attw exclusion, and only those', () => {
  // The #1518 attw exemption is scoped to pure-CSS targets: the plain string
  // form the workspace manifests use and the condition-object `default` form
  // the pack synthesizer emits. JS modules and other asset kinds stay checked.
  expect(
    cssExportSubpaths({
      '.': './src/index.ts',
      './theme.css': './src/theme.css',
    }),
  ).toEqual(['./theme.css']);
  expect(
    cssExportSubpaths({
      '.': { types: './src/index.d.ts', import: './src/index.js', default: './src/index.js' },
      './theme.css': { default: './src/theme.css' },
    }),
  ).toEqual(['./theme.css']);
  // A non-CSS asset target borrows nothing: no subpath, no exclusion flag.
  expect(
    cssExportSubpaths({
      './data.json': './src/data.json',
      './theme': './src/theme.scss',
    }),
  ).toEqual([]);
  expect(cssExportSubpaths(undefined)).toEqual([]);
});

// ─── Publish-surface scan (#1633) ──────────────────────────────────────────
//
// Three classes: the retired installed-tree command form, template scripts
// that name a file path, and one file asserting both sides of a contract.
// Every class carries a red sample (the fixture that must fail) and a green
// assertion against the LIVE shipped surface, so the gate's honesty is proven
// on the repository every run: a rule that stopped matching would fail the
// green half, and a rule that never fails would fail the red half.

const repoRoot = join(import.meta.dirname!, '..', '..');

/** Red sample: the retired installed-tree command form in shipped prose. */
test('publish surface: the installed-tree command form fails (red sample)', () => {
  const violations = findPublishSurfaceViolations(
    '@openelement/router',
    'README.md',
    'Build it:\n\n```bash\nnode node_modules/@openelement/router/src/cli/build.js\n```\n',
  );
  expect(violations.length, JSON.stringify(violations)).toEqual(1);
  expect(violations[0].line).toEqual(4);
  expect(violations[0].message).toContain('installed-tree command form');
  // A bin-form command in the same position is clean.
  expect(
    findPublishSurfaceViolations(
      '@openelement/router',
      'README.md',
      '```bash\nopenelement build\n```\n',
    ),
  ).toEqual([]);
});

test('publish surface: template scripts must be bare commands (red and green samples)', () => {
  const barePath = JSON.stringify({
    scripts: {
      dev: 'vite',
      check: 'tsc --noEmit',
      test: 'node --test',
      build: 'openelement build',
      start: 'openelement start',
    },
  });
  expect(
    findTemplateScriptViolations('@openelement/create', 'templates/package.json.tmpl', barePath),
  ).toEqual([]);
  const pathForm = JSON.stringify({
    scripts: {
      build: 'node node_modules/@openelement/router/src/cli/build.js',
      start: 'node ./src/cli.js',
    },
  });
  const violations = findTemplateScriptViolations(
    '@openelement/create',
    'templates/package.json.tmpl',
    pathForm,
  );
  expect(violations.length, JSON.stringify(violations)).toEqual(2);
  for (const violation of violations) expect(violation.message).toContain('names a file path');
  // A flag-only value never trips the path rule (all flags, one bare command).
  expect(
    findTemplateScriptViolations(
      '@openelement/create',
      'templates/package.json.tmpl',
      JSON.stringify({ scripts: { check: 'tsc --noEmit --pretty false' } }),
    ),
  ).toEqual([]);
});

test('publish surface: one file asserting both contract terms fails (red sample)', () => {
  const text =
    'The scaffold ships a design-token sheet (no Tailwind).\n\nIt is the Tailwind-ON default.\n';
  const violations = findPublishSurfaceViolations('@openelement/create', 'README.md', text);
  expect(violations.length, JSON.stringify(violations)).toEqual(1);
  expect(violations[0].message).toContain("asserts both 'no Tailwind' and 'Tailwind-ON'");
});

test('publish surface: the live shipped surface is clean (green half of every rule)', () => {
  const create = JSON.parse(
    readFileSync(join(repoRoot, 'packages/create/package.json'), 'utf8'),
  ) as { files: string[] };
  const surfaces: string[] = [];
  for (const entry of readdirSync(join(repoRoot, 'packages'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const readme = join(repoRoot, 'packages', entry.name, 'README.md');
    if (existsSync(readme)) surfaces.push(readme);
  }
  // The create package's shipped payload, from its own `files` allowlist.
  for (const entry of create.files) {
    const path = join(repoRoot, 'packages/create', entry);
    if (statSync(path).isFile()) surfaces.push(path);
    else
      for (const file of readdirSync(path, { recursive: true, withFileTypes: true })) {
        if (file.isFile()) surfaces.push(join(file.parentPath, file.name));
      }
  }
  expect(surfaces.length, 'the shipped surface must not be empty').toBeGreaterThan(10);
  const violations: ArtifactViolation[] = [];
  for (const path of surfaces) {
    const relative = path.slice(repoRoot.length + 1);
    violations.push(
      ...findPublishSurfaceViolations(
        `@openelement/${relative.split('/')[1]}`,
        relative,
        readFileSync(path, 'utf8'),
      ),
    );
  }
  expect(violations, JSON.stringify(violations, null, 2)).toEqual([]);
});
