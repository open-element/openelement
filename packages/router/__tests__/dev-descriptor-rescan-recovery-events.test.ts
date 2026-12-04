/**
 * #1827 — the dev 500 non-recovery is a DEGRADED-DESCRIPTOR class, not a single
 * write-order accident. This suite proves the class from the dev-server side:
 *
 * 1. TRIGGER CLASS: the CI instance armed the degradation with a route CONTENT
 *    change (`dev-descriptor-rescan-recovery.test.ts`). The same descriptor
 *    rescan is also scheduled by the other route-directory watcher events; this
 *    suite drives the `unlink` event instead and requires the same recovery
 *    contract. If the fix only understood the CI write order, this test stays
 *    red.
 * 2. HMR ACCOUNTING: a normal (healthy) route edit still announces exactly ONE
 *    descriptor reload, and a normal page-component edit stays on the ordinary
 *    module-invalidation path (no extra descriptor rescan). The recovery fix
 *    must not multiply or suppress the dev channel's updates.
 *
 * Both tests run against a real Vite dev server over real HTTP; they observe the
 * dev channel's pushes by wrapping the client environment's HMR send.
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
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
    countText: { attribute: false, default: 'count=0' },
  },
});

export default function NotesPage(props: { countText: string }) {
  return (
    <main>
      <h1>dev-descriptor-rescan events notes</h1>
      <p id='note-count'>{props.countText}</p>
    </main>
  );
}
`;

const NOTES_ROUTE_TSX = `import { definePage } from '@openelement/router';
import NotesPage from '../../components/page-notes-index.tsx';

export function loader() {
  return { count: 1 };
}

export default definePage(NotesPage, {
  renderIntent: { mode: 'dynamic' },
  head: { title: 'dev descriptor rescan events' },
  props({ data }: { data?: { count: number } }) {
    return { countText: \`count=\${data?.count ?? 0}\` };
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
  server: ViteDevServer;
  /** Every payload the dev server pushed to clients (a descriptor rescan sends full-reload). */
  hotPayloads: Array<{ type?: string }>;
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
  const hotPayloads: DevHandle['hotPayloads'] = [];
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
    hotPayloads.push(payload as DevHandle['hotPayloads'][number]);
    return originalSend(payload as never);
  };
  return {
    base: localUrl.replace(/\/$/, ''),
    server,
    hotPayloads,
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

async function waitForRescanAnnouncement(handle: DevHandle, what: string): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (handle.rescanCount() > 0) return;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
  }
  throw new Error(`timed out waiting for a descriptor rescan announcement (${what})`);
}

async function waitForBrokenPage(handle: DevHandle): Promise<PageResponse> {
  const deadline = Date.now() + 10_000;
  let last: PageResponse = { status: 200, body: '' };
  while (Date.now() < deadline) {
    last = await getPage(handle);
    if (last.status === 500) return last;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(
    `the broken page component never surfaced a server error ` +
      `(last: status=${last.status}, body=${last.body.slice(0, 200)})`,
  );
}

const RECOVERY_DEADLINE_MS = 15_000;

async function waitForRecovery(handle: DevHandle): Promise<PageResponse> {
  const deadline = Date.now() + RECOVERY_DEADLINE_MS;
  let last: PageResponse = { status: 0, body: '' };
  while (Date.now() < deadline) {
    last = await getPage(handle);
    if (last.status === 200 && last.body.includes('dev-descriptor-rescan events notes'))
      return last;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  const degraded = last.body.includes('has no generated server renderer');
  throw new Error(
    `page did not recover within ${RECOVERY_DEADLINE_MS}ms after the revert ` +
      `(last: status=${last.status}` +
      `${degraded ? ', OE_PROGRAM_MISSING "has no generated server renderer"' : ''})`,
  );
}

let handle: DevHandle;
let previousCwd: string;

beforeAll(async () => {
  writeFixture();
  // The dev channels scan from process.cwd() at request time (#951), so the
  // fixture is the process cwd for this file's whole run.
  previousCwd = process.cwd();
  process.chdir(FIXTURE_DIR);
  handle = await bootDev();
});

afterAll(async () => {
  await handle?.close();
  process.chdir(previousCwd);
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

test(
  '#1827: a route UNLINK rescan that reads a broken page component still recovers after the revert',
  // Booting a real dev server plus watcher round-trips: the router project's
  // 60 s default leaves too little headroom on a loaded CI runner.
  { timeout: 120_000 },
  async () => {
    const initial = await getPage(handle);
    expect(initial.status, 'GET /notes before the edit').toBe(200);
    expect(initial.body).toContain('dev-descriptor-rescan events notes');

    // 1. The page component is transiently broken, and an UNRELATED route is
    //    removed. The `unlink` watcher event schedules the debounced descriptor
    //    rescan, which therefore re-reads the page component while it is broken
    //    (the CI instance used a route content `change`; this is the other
    //    route-directory event spelling of the same degradation class).
    writeFileSync(COMPONENT_PATH, `${NOTES_PAGE_TSX}\nexport const __devBroken = ;\n`, 'utf8');
    rmSync(EXTRA_ROUTE_PATH);

    await waitForRescanAnnouncement(handle, 'route unlink');
    const broken = await waitForBrokenPage(handle);
    expect(broken.status, 'GET /notes while the page component is broken').toBe(500);

    // 2. Revert ONLY the page component: no route/island edit follows, so a
    //    component edit is the only invalidation the dev server receives.
    writeFileSync(COMPONENT_PATH, NOTES_PAGE_TSX, 'utf8');

    const recovered = await waitForRecovery(handle);
    expect(recovered.body).toContain('dev-descriptor-rescan events notes');
    // Recovery came from the component-edit invalidation alone: no second
    // descriptor rescan (a rescan would announce itself again on the channel).
    expect(handle.rescanCount()).toBe(1);
  },
);

test(
  '#1827: a healthy route edit still announces exactly one descriptor reload, and a healthy component edit stays off the rescan path',
  { timeout: 120_000 },
  async () => {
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
