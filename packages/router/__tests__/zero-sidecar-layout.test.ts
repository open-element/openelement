/**
 * ADR-0207 convention layouts (`app/layout.tsx` and configured named layouts)
 * authored without an `export const openElement` sidecar.
 *
 * A layout is always rendered through its host tag, so a zero-sidecar layout
 * function (static or live, Light DOM or native DSD) must be admitted under
 * its configured tag instead of declining to the class path, while a
 * class-based layout keeps its existing class registration.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, test } from 'vitest';
import { buildApp } from '../src/vite/index.ts';
import { readComponentDeclaration } from '../src/vite/internal/component-declaration.ts';
import { resetBuildExitRecords } from '../src/vite/internal/build-diagnostics.ts';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import { scanDeclaredElementTags } from '../src/vite/internal/ssg/declared-element-tags.ts';
import { layoutModuleFallbackTags } from '../src/vite/internal/ssg/layout-plan.ts';
import { relativeModuleResolver } from './relative-module-resolver-testlib.ts';

const REPO_ROOT = join(import.meta.dirname, '../../..');
const cleanupDirs: string[] = [];

afterEach(async () => {
  resetBuildExitRecords();
  for (const dir of cleanupDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-zero-layout-'));
  cleanupDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, rel);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  await mkdir(join(dir, 'node_modules/@openelement'), { recursive: true });
  for (const pkg of ['protocol', 'element', 'compiler', 'router'] as const) {
    await symlink(
      await realpath(join(REPO_ROOT, 'packages', pkg)),
      join(dir, 'node_modules/@openelement', pkg),
      'dir',
    );
  }
  await symlink(
    await realpath(dirname(fileURLToPath(import.meta.resolve('vite/package.json')))),
    join(dir, 'node_modules/vite'),
    'dir',
  );
  return dir;
}

const PAGE = `export default function HomePage() {
  return <main data-page-home>Home content</main>;
}
`;

async function buildWithLayout(layoutSource: string): Promise<string> {
  const root = await createProject({
    'package.json': JSON.stringify({
      name: 'zero-sidecar-layout-app',
      private: true,
      type: 'module',
    }),
    'vite.config.js': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({ routesDir: 'app/routes', islandsDir: 'app/components' })],
};
`,
    'app/layout.tsx': layoutSource,
    'app/routes/index.tsx': PAGE,
  });
  await buildApp({ root, logLevel: 'silent' });
  return await readFile(join(root, 'dist-public/index.html'), 'utf8');
}

test('zero-sidecar static Light DOM app/layout.tsx renders through its host tag', async () => {
  const html =
    await buildWithLayout(`export default function AppLayout(props: { currentPath?: string }) {
  return (
    <div class="zero-layout">
      <header data-layout-header data-current-path={props.currentPath}>Static shell</header>
      <slot></slot>
    </div>
  );
}
`);
  expect(html).toContain('<app-layout');
  expect(html).toContain('data-layout-header');
  expect(html).toContain('data-current-path="/"');
  expect(html).toContain('data-page-home');
}, 60_000);

test('zero-sidecar native DSD app/layout.tsx generates its layout host producer', async () => {
  const html = await buildWithLayout(`export default function AppLayout() {
  return (
    <template shadowrootmode="open">
      <div class="zero-shadow-layout">
        <header data-shadow-header>Shadow shell</header>
        <slot></slot>
      </div>
    </template>
  );
}
`);
  expect(html).toContain('<app-layout');
  expect(html).toContain('<template shadowrootmode="open"');
  expect(html).toContain('data-shadow-header');
  expect(html).toContain('data-page-home');
}, 60_000);

test('zero-sidecar live app/layout.tsx using signal renders under its configured tag', async () => {
  const html = await buildWithLayout(`import { signal } from '@openelement/element';

export default function AppLayout() {
  const label = signal('live-layout-ready');
  return (
    <div class="zero-live-layout">
      <header>{label.value}</header>
      <slot></slot>
    </div>
  );
}
`);
  expect(html).toContain('<app-layout');
  expect(html).toContain('live-layout-ready');
  expect(html).toContain('data-page-home');
}, 60_000);

function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const cause = (error as { cause?: unknown }).cause;
  return [error.message, cause === undefined ? '' : errorText(cause)].join('\n');
}

async function expectLayoutBuildFailure(layoutSource: string, code: string): Promise<void> {
  const root = await createProject({
    'package.json': JSON.stringify({
      name: 'zero-sidecar-layout-invalid',
      private: true,
      type: 'module',
    }),
    'vite.config.js': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({ routesDir: 'app/routes', islandsDir: 'app/components' })],
};
`,
    'app/layout.tsx': layoutSource,
    'app/routes/index.tsx': PAGE,
  });
  let failure: unknown;
  try {
    await buildApp({ root, logLevel: 'silent' });
  } catch (error) {
    failure = error;
  }
  expect(failure, 'the layout must fail the build closed').toBeDefined();
  expect(errorText(failure)).toContain(code);
}

test('unprovable liveness in a zero-sidecar layout still fails with OEC9050', async () => {
  await expectLayoutBuildFailure(
    `export default function AppLayout() {
  const attrs = getAttrs();
  return <div {...attrs}><slot></slot></div>;
}
declare function getAttrs(): Record<string, unknown>;
`,
    'OEC9050',
  );
}, 60_000);

test('an invalid native DSD root in a zero-sidecar layout still fails with OEC9052', async () => {
  await expectLayoutBuildFailure(
    `export default function AppLayout() {
  const mode = 'open';
  return <template shadowrootmode={mode}><slot></slot></template>;
}
`,
    'OEC9052',
  );
}, 60_000);

test('class-based app/layout.tsx stays on the class registration path', async () => {
  const root = await createProject({
    'app/layout.tsx': `export default class AppLayout extends HTMLElement {
  render() {
    return null;
  }
}
`,
  });
  const layout = { tagName: 'app-layout', import: './app/layout.tsx', props: {} };
  const fallbackTags = layoutModuleFallbackTags(root, layout, undefined);
  expect(fallbackTags.get(join(root, 'app/layout.tsx'))).toBe('app-layout');
  expect(
    layoutModuleFallbackTags(root, layout, {
      docs: { tagName: 'docs-layout', import: './app/layouts/docs.tsx', props: {} },
    }),
  ).toEqual(
    new Map([
      [join(root, 'app/layout.tsx'), 'app-layout'],
      [join(root, 'app/layouts/docs.tsx'), 'docs-layout'],
    ]),
  );
  expect(
    readComponentDeclaration(await readFile(join(root, 'app/layout.tsx'), 'utf8'), 'app-layout')
      .kind,
  ).toBe('absent');
  const scanned = await scanDeclaredElementTags({
    root,
    resolve: relativeModuleResolver(),
    seeds: [join(root, 'app/layout.tsx')],
    fallbackTags,
  });
  expect(scanned.tags.size).toBe(0);
  expect(scanned.hostExports.size).toBe(0);
  expect(scanned.notes).toEqual([]);

  const descriptor = buildEntryDescriptor(
    [{ path: '/', filePath: 'index.tsx', type: 'page', varName: 'pageIndex' }],
    {
      layout,
      declaredElementTags: scanned.tags,
      declaredElementHostExports: scanned.hostExports,
    },
  );
  expect(descriptor.layout.default).not.toHaveProperty('generatedHostExport');
  const entry = renderEntry(descriptor);
  expect(entry).toContain('__registerSsrComponent("app-layout", __layout_0.default)');
  expect(entry).not.toContain('__registerSsrIsland("app-layout"');
});
