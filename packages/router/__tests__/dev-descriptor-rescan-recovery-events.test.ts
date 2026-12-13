import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ViteDevServer } from 'vite';
import { openElement } from '../src/vite/app-vite.ts';

const FIXTURE_DIR = join(
  import.meta.dirname!,
  '../__test_fixtures__/dev-descriptor-rescan-recovery-events',
);

/** The generated page root the route renders through its compiler host producer. */
const NOTES_PAGE_TSX = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'notes-index',
  root: 'shadow',
  properties: {
    rows: { attribute: false, default: [] },
    countText: { attribute: false, default: 'count=0' },
  },
});

export default function NotesPage(props: {
  rows: Array<{ id: string; title: string; href: string }>;
  countText: string;
}) {
  const rows = props.rows ?? [];
  const countText = props.countText ?? 'count=0';
  return (
    <main>
      <h1>dev-descriptor-rescan events notes</h1>
      <p id='note-count'>{countText}</p>
      <ul>
        {rows.map((note) => (
          <li key={note.id}>
            <a href={note.href}>{note.title}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}
`;

const NOTES_ROUTE_TSX = `import { definePage, type PagePropsContext } from '@openelement/router';
import NotesPage from '../../components/page-notes-index.tsx';

interface NotesData {
  rows: Array<{ id: string; title: string; href: string }>;
  count: number;
}

export function loader(): NotesData {
  return {
    rows: [{ id: 'seed-1', title: 'Seed note one', href: '/notes/seed-1' }],
    count: 1,
  };
}

export default definePage(NotesPage, {
  renderIntent: { mode: 'dynamic' },
  head: { title: 'dev descriptor rescan events' },
  props({ data }: PagePropsContext<NotesData>) {
    return {
      rows: data?.rows ?? [],
      countText: \`count=\${data?.count ?? 0}\`,
    };
  },
});
`;

/** A second, unrelated route: its removal is the non-CI trigger spelling. */
const EXTRA_PAGE_TSX = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'extra-index', root: 'shadow', properties: {} });

export default function ExtraPage() {
  return <main><h1>extra page</h1></main>;
}
`;

const EXTRA_ROUTE_TSX = `import { definePage } from '@openelement/router';
import ExtraPage from '../components/page-extra-index.tsx';

export default definePage(ExtraPage, {
  renderIntent: { mode: 'dynamic' },
  head: { title: 'extra' },
});
`;

const COMPONENT_PATH = join(FIXTURE_DIR, 'app/components/page-notes-index.tsx');
const ROUTE_PATH = join(FIXTURE_DIR, 'app/routes/notes/index.tsx');
const EXTRA_ROUTE_PATH = join(FIXTURE_DIR, 'app/routes/extra.tsx');
const IMPORTED_TYPE_PATH = join(FIXTURE_DIR, 'app/types/typed-note.ts');
const IMPORTED_TYPE = 'export interface NoteProps { label: string }';
const TYPED_NOTE = `import { defineIslandConfig } from '@openelement/router';
import type { NoteProps } from '../types/typed-note';
export const openElement = defineIslandConfig({ tag: 'typed-note', root: 'shadow', properties: { label: {} } });
export default function TypedNote(props: NoteProps) { return <p>{props.label}</p>; }
`;
const TYPED_ROUTE = `import { definePage } from '@openelement/router';
import TypedNote from '../components/typed-note.tsx';
export default definePage(TypedNote, { renderIntent: { mode: 'dynamic' }, props() { return { label: 'type ready' }; } });
`;

function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of [
    'app/routes/notes',
    'app/components',
    'app/islands',
    'app/types',
    'node_modules/@openelement',
  ]) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeFileSync(join(FIXTURE_DIR, 'index.html'), '<html><body></body></html>', 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { module: 'ESNext', moduleResolution: 'bundler' },
      include: ['app'],
    }),
    'utf8',
  );
  writeFileSync(COMPONENT_PATH, NOTES_PAGE_TSX, 'utf8');
  writeFileSync(ROUTE_PATH, NOTES_ROUTE_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/components/page-extra-index.tsx'), EXTRA_PAGE_TSX, 'utf8');
  writeFileSync(EXTRA_ROUTE_PATH, EXTRA_ROUTE_TSX, 'utf8');
  writeFileSync(IMPORTED_TYPE_PATH, IMPORTED_TYPE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/components/typed-note.tsx'), TYPED_NOTE, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/typed.tsx'), TYPED_ROUTE, 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({
      name: 'dev-descriptor-rescan-recovery-events-fixture',
      private: true,
      type: 'module',
    }),
    'utf8',
  );
  // The generated entry imports `@openelement/router` by package name; the
  // fixture sits inside the router package, so it needs its own resolution edge
  // (every in-repo fixture carries the same symlink).
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
}

interface DevHandle {
  base: string;
  descriptorReloads: () => number;
  /** The plugin's own rescan announcement (`[router-vite] Sources changed: … - reloading`). */
  rescanCount: () => number;
  close: () => Promise<void>;
}

async function bootDev(): Promise<DevHandle> {
  const { createServer } = await import('vite');
  // Vite derives `import.meta.env.DEV` from NODE_ENV at config resolution; pin
  // the dev branch explicitly so a production-flavoured shell cannot serve the
  // prod entry (the same guard every dev-server integration test uses).
  const ambientNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  let server: ViteDevServer;
  try {
    server = await createServer({
      root: FIXTURE_DIR,
      logLevel: 'silent',
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { host: '127.0.0.1', port: 0 },
      plugins: openElement({
        routesDir: 'app/routes',
        islandsDir: 'app/islands',
        layout: false,
      }),
    });
  } finally {
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
  }
  await server.listen(0, '127.0.0.1');
  const localUrl = server.resolvedUrls?.local?.[0];
  if (localUrl === undefined) throw new Error('dev server did not publish a local URL');
  // Observe the dev channel's pushes: a successful descriptor rescan announces
  // itself with a full reload. A real browser connection is unnecessary for the
  // HTTP contract this test proves.
  const hotPayloads: Array<{ type?: string }> = [];
  const rescanAnnouncements: string[] = [];
  const originalConsoleInfo = console.info.bind(console);
  const consoleInfo = vi.spyOn(console, 'info').mockImplementation((...args: unknown[]) => {
    const message = args[0];
    if (typeof message === 'string' && message.includes('[router-vite] Sources changed:')) {
      rescanAnnouncements.push(message);
    }
    originalConsoleInfo(...args);
  });
  const hot = server.environments.client.hot;
  const originalSend = hot.send.bind(hot);
  hot.send = (payload: unknown) => {
    hotPayloads.push(payload as { type?: string });
    return originalSend(payload as never);
  };
  return {
    base: localUrl.replace(/\/$/, ''),
    descriptorReloads: () => hotPayloads.filter((payload) => payload.type === 'full-reload').length,
    rescanCount: () => rescanAnnouncements.length,
    close: async () => {
      consoleInfo.mockRestore();
      await server.close();
    },
  };
}

interface PageResponse {
  status: number;
  body: string;
}

async function getPage(handle: DevHandle): Promise<PageResponse> {
  const response = await fetch(`${handle.base}/notes`);
  return { status: response.status, body: await response.text() };
}

let handle: DevHandle;
let previousCwd: string;

// A recovered HTTP response can precede the watcher's queued reload. Each
// case needs its own server so a previous edit cannot count toward its +1.
beforeEach(async () => {
  writeFixture();
  previousCwd = process.cwd();
  process.chdir(FIXTURE_DIR);
  handle = await bootDev();
});

afterEach(async () => {
  await handle?.close();
  process.chdir(previousCwd);
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

test.each(['change', 'unlink'] as const)(
  '#1827: a broken generated page recovers after a route %s rescan',
  { timeout: 120_000 },
  async (event) => {
    const initial = await getPage(handle);
    expect(initial.status).toBe(200);
    expect(initial.body).toContain('dev-descriptor-rescan events notes');
    expect(initial.body).toContain('count=1');
    const rescansBefore = handle.rescanCount();

    writeFileSync(COMPONENT_PATH, `${NOTES_PAGE_TSX}\nexport const __devBroken = ;\n`, 'utf8');
    if (event === 'change') {
      writeFileSync(ROUTE_PATH, NOTES_ROUTE_TSX.replace('Seed note one', 'Seed note two'));
    } else {
      rmSync(EXTRA_ROUTE_PATH);
    }

    await vi.waitFor(
      () =>
        expect(handle.rescanCount(), `descriptor rescan after route ${event}`).toBeGreaterThan(
          rescansBefore,
        ),
      { timeout: 10_000, interval: 20 },
    );
    await vi.waitFor(async () => expect((await getPage(handle)).status).toBe(500), {
      timeout: 10_000,
      interval: 100,
    });

    // Reverting just the component must serve the updated descriptor again.
    writeFileSync(COMPONENT_PATH, NOTES_PAGE_TSX, 'utf8');
    await vi.waitFor(
      async () => {
        const recovered = await getPage(handle);
        expect(recovered.status, recovered.body.slice(0, 200)).toBe(200);
        expect(recovered.body).toContain('dev-descriptor-rescan events notes');
        expect(recovered.body).toContain('count=1');
        if (event === 'change') expect(recovered.body).toContain('Seed note two');
      },
      { timeout: 15_000, interval: 100 },
    );
    expect(handle.rescanCount()).toBe(rescansBefore + 1);
  },
);

test(
  '#1827: a healthy route edit still announces exactly one descriptor reload, and a healthy component edit stays off the rescan path',
  { timeout: 120_000 },
  async () => {
    expect((await getPage(handle)).status).toBe(200);
    const rescansBefore = handle.rescanCount();
    const reloadsBefore = handle.descriptorReloads();

    // A normal route edit: exactly one descriptor rescan announcement.
    writeFileSync(
      ROUTE_PATH,
      NOTES_ROUTE_TSX.replace("title: 'dev descriptor rescan events'", "title: 'route edit'"),
      'utf8',
    );
    const routeDeadline = Date.now() + 10_000;
    while (handle.rescanCount() === rescansBefore) {
      if (Date.now() > routeDeadline)
        throw new Error('route edit did not announce a descriptor reload');
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    }
    // No duplicate rescan races in behind the first one: the debounced queue
    // owns one rescan per edit.
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
    expect(handle.rescanCount()).toBe(rescansBefore + 1);
    expect(handle.descriptorReloads()).toBe(reloadsBefore + 1);
    const afterRouteEdit = await getPage(handle);
    expect(afterRouteEdit.status).toBe(200);

    // A normal page-component edit: ordinary module invalidation (one client
    // reload), no descriptor rescan; the served page picks up the new content.
    // SSR alone does not load the browser's module graph on a fresh server.
    const component = await fetch(`${handle.base}/app/components/page-notes-index.tsx`);
    expect(component.status).toBe(200);
    await component.text();
    const reloadsBeforeComponentEdit = handle.descriptorReloads();
    writeFileSync(
      COMPONENT_PATH,
      NOTES_PAGE_TSX.replace('dev-descriptor-rescan events notes', 'component edit notes'),
      'utf8',
    );
    const componentDeadline = Date.now() + 10_000;
    let afterComponentEdit: PageResponse = { status: 0, body: '' };
    while (Date.now() < componentDeadline) {
      afterComponentEdit = await getPage(handle);
      if (
        afterComponentEdit.status === 200 &&
        afterComponentEdit.body.includes('component edit notes')
      ) {
        break;
      }
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
    }
    expect(afterComponentEdit.status).toBe(200);
    expect(afterComponentEdit.body).toContain('component edit notes');
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
    expect(handle.rescanCount(), 'a component edit must not schedule a descriptor rescan').toBe(
      rescansBefore + 1,
    );
    expect(
      handle.descriptorReloads(),
      'a component edit keeps its ordinary single HMR reload',
    ).toBe(reloadsBeforeComponentEdit + 1);
  },
);

test('a type-only dependency updates both dev environments and recovers after removal', async () => {
  async function readModule() {
    const response = await fetch(`${handle.base}/app/components/typed-note.tsx`);
    return { status: response.status, body: await response.text() };
  }
  async function readPage() {
    const response = await fetch(`${handle.base}/typed`);
    return { status: response.status, body: await response.text() };
  }
  const type = (name: string) => new RegExp(`name: "label",[^{}]+type: "${name}"`, 'u');
  const initial = await readModule();
  expect(initial.status).toBe(200);
  expect(initial.body).toMatch(type('string'));
  expect(initial.body).not.toMatch(/from\s+["'][^"']*\/types\/typed-note/u);
  const html = await readPage();
  expect(html.status).toBe(200);
  expect(html.body).toMatch(/<template shadowrootmode="open">[\s\S]*?type ready/u);

  writeFileSync(IMPORTED_TYPE_PATH, IMPORTED_TYPE.replace('string', 'number'), 'utf8');
  await vi.waitFor(
    async () => {
      const module = await readModule();
      expect(module.status).toBe(200);
      expect(module.body).toMatch(type('number'));
      expect((await readPage()).status).toBe(200);
    },
    { timeout: 10_000, interval: 100 },
  );

  rmSync(IMPORTED_TYPE_PATH);
  await vi.waitFor(
    async () => {
      const module = await readModule();
      const page = await readPage();
      expect(module.status).toBe(500);
      expect(module.body).toContain('OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED');
      expect(page.status).toBe(500);
    },
    { timeout: 10_000, interval: 100 },
  );

  writeFileSync(IMPORTED_TYPE_PATH, IMPORTED_TYPE, 'utf8');
  await vi.waitFor(
    async () => {
      const module = await readModule();
      const page = await readPage();
      expect(module.status).toBe(200);
      expect(module.body).toMatch(type('string'));
      expect(page.status).toBe(200);
      expect(page.body).toContain('type ready');
    },
    { timeout: 10_000, interval: 100 },
  );
});
