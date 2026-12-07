import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ComponentPackageBuildError, buildComponentPackage } from '@openelement/compiler/package';
import { parseDiagnosticReport } from '../../packages/protocol/src/diagnostics.ts';
import { afterEach, expect, test } from 'vitest';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture(
  files: Record<string, string>,
  manifest: Record<string, unknown> = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-error-catalog-'));
  roots.push(root);
  const namespace = join(root, 'node_modules/@openelement');
  await mkdir(namespace, { recursive: true });
  for (const name of ['router', 'compiler', 'element', 'protocol']) {
    await symlink(join(repo, 'packages', name), join(namespace, name), 'junction');
  }
  await symlink(join(repo, 'node_modules/vite'), join(root, 'node_modules/vite'), 'junction');
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({ name: 'oe-error-catalog', type: 'module', ...manifest }),
  );
  for (const [relative, contents] of Object.entries(files)) {
    const path = join(root, relative);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  }
  return root;
}

const config = `
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';
export default defineConfig({ plugins: [openElement()] });
`;
const route = `
import { definePage } from '@openelement/router';
import ProofPage from '../components/proof-page.tsx';
export default definePage(ProofPage, { renderIntent: { mode: 'static' } });
`;
const page = `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ tag: 'proof-page', root: 'shadow' });
export default function ProofPage() { return <main><proof-card></proof-card></main>; }
`;
const styledIsland = `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  hydrate: 'load', ssr: false, root: 'light', styles: ['./proof-card.css'],
});
export default function ProofCard() { return <article>Hello</article>; }
`;

function build(root: string) {
  return spawnSync(
    process.execPath,
    [join(repo, 'packages/router/src/cli/cli.ts'), 'build', '--diagnostics-file=report.json'],
    { cwd: root, encoding: 'utf8', timeout: 60_000 },
  );
}

async function expectReference(codes: readonly string[]) {
  for (const locale of ['', 'zh/']) {
    const html = await readFile(join(repo, 'www/dist', locale, 'errors/index.html'), 'utf8');
    for (const code of codes) {
      expect(
        html.includes(`id="${code}"`),
        `${locale}${code} missing from the built error reference`,
      ).toBe(true);
    }
    expect(html).toContain('id="internal-diagnostics"');
  }
}

test('a real route style failure resolves the reported codes in both locales', async () => {
  const root = await fixture({
    'vite.config.ts': config,
    'app/routes/index.tsx': "import '../components/missing-leaf.ts';" + route,
    'app/components/proof-page.tsx': page,
    'app/islands/proof-card.tsx': styledIsland,
    'app/islands/proof-card.css': 'article { color: teal; }',
  });
  const failed = build(root);
  expect(failed.status, failed.stderr).toBe(1);
  const report = parseDiagnosticReport(await readFile(join(root, 'report.json'), 'utf8'));
  expect(report.ok).toBe(false);
  expect(report.diagnostics).toContainEqual(
    expect.objectContaining({
      code: 'OE_ROUTE_STYLE_UNRESOLVED_IMPORT',
      severity: 'warning',
      phase: 'build',
      file: expect.stringMatching(/app[\\/]routes[\\/]index\.tsx$/u),
    }),
  );
  await expectReference(report.diagnostics.map(({ code }) => code));

  await writeFile(join(root, 'app/components/missing-leaf.ts'), 'export {};');
  await rm(join(root, 'report.json'));
  const repaired = build(root);
  expect(repaired.status, repaired.stderr).toBe(0);
  await expect(readFile(join(root, 'report.json'), 'utf8')).rejects.toMatchObject({
    code: 'ENOENT',
  });
}, 120_000);

test('the CLI route-scan wrapper and its catalogued classification cause are discoverable', async () => {
  const root = await fixture({
    'vite.config.ts': config,
    'app/routes/index.tsx': `
import { element, OpenElement } from '@openelement/element';
import { definePage } from '@openelement/router';
export function AboutPage(props: { title: string }) { return <main>{props.title}</main>; }
@element('about-page', { root: 'light' })
class AboutElement extends OpenElement {}
export default definePage(AboutPage);
`,
  });
  const failed = build(root);
  expect(failed.status, failed.stderr).toBe(1);
  const report = parseDiagnosticReport(await readFile(join(root, 'report.json'), 'utf8'));
  expect(report.ok).toBe(false);
  expect(report.diagnostics).toContainEqual(
    expect.objectContaining({
      code: 'ROUTE_SCAN_ERROR',
      message: expect.stringContaining('more than one page-owning lane'),
    }),
  );
  await expectReference([
    ...report.diagnostics.map(({ code }) => code),
    'OE_ROUTE_SCAN_AMBIGUOUS_PAGE_MODULE',
  ]);
}, 120_000);

test('the public component package build failure has an exact error-reference anchor', async () => {
  const root = await fixture(
    {
      'src/leaf.tsx':
        "import './leaf.css';\nexport function Leaf(props: { label: string }) { return <p>{props.label}</p>; }",
      'src/leaf.css': '@import "./theme.css";',
    },
    { version: '1.0.0', exports: { './leaf': './src/leaf.tsx' } },
  );
  let failure: unknown;
  try {
    buildComponentPackage({ root, outDir: join(root, 'dist-package') });
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(ComponentPackageBuildError);
  expect(failure).toMatchObject({
    code: 'OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID',
    file: 'src/leaf.css',
  });
  if (!(failure instanceof ComponentPackageBuildError))
    throw new Error('Expected a package build error');
  await expectReference([failure.code]);

  await writeFile(join(root, 'src/leaf.css'), 'p { color: teal; }');
  const repaired = buildComponentPackage({ root, outDir: join(root, 'dist-package') });
  expect(repaired.files).toContain('styles/leaf.css');
}, 30_000);
