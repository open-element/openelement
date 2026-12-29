import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import type { PackageInfo } from './package-graph.ts';
import { rewritePrivateSpecifiers } from './packed-private-inline.ts';

const privatePackages: readonly PackageInfo[] = [
  {
    name: '@openelement/protocol',
    version: '1.0.0-beta.3',
    dir: '/private/protocol',
    deps: [],
    exports: {
      '.': './src/index.ts',
      './errors': './src/errors.ts',
      './Internal/Widget.v2+Extra': './src/internal/widget-extra.ts',
    },
    importKeys: new Set<string>(),
    importValues: {},
  },
  {
    name: '@openelement/compiler',
    version: '1.0.0-beta.3',
    dir: '/private/compiler',
    deps: [],
    exports: {
      '.': './src/index.ts',
      './internal/Type.Check': './src/internal/type-check.ts',
    },
    importKeys: new Set<string>(),
    importValues: {},
  },
];

async function fixture(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-pack-inline-'));
  for (const [relative, source] of Object.entries(files)) {
    const path = join(root, relative);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, source);
  }
  return root;
}

test('AST rewrite covers static, re-export, dynamic and type imports without touching comments or strings', async () => {
  const root = await fixture({
    'src/entry.js': [
      "// import { x } from '@openelement/protocol/errors';",
      'const sample = "@openelement/protocol/errors";',
      "import { OpenElementError } from '@openelement/protocol/errors';",
      "export { thing } from '@openelement/protocol/Internal/Widget.v2+Extra';",
      "const lazy = () => import('@openelement/compiler/internal/Type.Check');",
      "const rootImport = import('@openelement/compiler');",
      '',
    ].join('\n'),
    'src/sub/entry.d.ts': [
      "import type { OpenElementError } from '@openelement/protocol/errors';",
      "export type Lazy = import('@openelement/compiler/internal/Type.Check').Thing;",
      '',
    ].join('\n'),
  });
  try {
    rewritePrivateSpecifiers('@openelement/element', root, privatePackages);
    const entry = await readFile(join(root, 'src/entry.js'), 'utf8');
    expect(entry).toContain("// import { x } from '@openelement/protocol/errors';");
    expect(entry).toContain('const sample = "@openelement/protocol/errors";');
    expect(entry).toContain("import { OpenElementError } from './_protocol/errors.js';");
    expect(entry).toContain("export { thing } from './_protocol/internal/widget-extra.js';");
    expect(entry).toContain("const lazy = () => import('./_compiler/internal/type-check.js');");
    expect(entry).toContain("const rootImport = import('./_compiler/index.js');");
    const declaration = await readFile(join(root, 'src/sub/entry.d.ts'), 'utf8');
    expect(declaration).toContain(
      "import type { OpenElementError } from '../_protocol/errors.js';",
    );
    expect(declaration).toContain(
      "export type Lazy = import('../_compiler/internal/type-check.js').Thing;",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Router targets Element internal export patterns and missing export targets fail closed', async () => {
  const root = await fixture({
    'src/router.js':
      "import '@openelement/protocol/errors';\nexport * from '@openelement/compiler';\n",
    'src/bad.js': "import '@openelement/protocol/missing';\n",
  });
  try {
    expect(() => rewritePrivateSpecifiers('@openelement/router', root, privatePackages)).toThrow(
      /private specifier '@openelement\/protocol\/missing'.*failing closed/,
    );
    // Router rewrite runs per file in directory order; verify a clean fixture too.
    await rm(join(root, 'src/bad.js'));
    rewritePrivateSpecifiers('@openelement/router', root, privatePackages);
    const router = await readFile(join(root, 'src/router.js'), 'utf8');
    expect(router).toContain("import '@openelement/element/internal/_protocol/errors';");
    expect(router).toContain("export * from '@openelement/element/internal/_compiler/index';");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
