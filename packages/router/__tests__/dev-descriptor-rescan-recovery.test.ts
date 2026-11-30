/**
 * #1827 — dev server must recover after a broken generated page component is
 * reverted, without a route/island edit and without a restart.
 *
 * The dev descriptor rescan is debounced and asynchronous: a ROUTE edit
 * re-derives the entry descriptor, and the static-component scan re-reads every
 * page component from disk. When the page component happens to be unparseable
 * at that moment (the author is mid-edit — exactly the write→break→revert
 * sequence the packed-consumer CI cell drives), the scan can only derive a
 * degraded record for it: no compiler-emitted host producer, no page-component
 * marker. The descriptor then drops the page root's host pairing and the entry
 * registers it class-only; the dev SSR registry guard clears the tag's host
 * renderer pair, so EVERY subsequent render of the page fails with
 * `OE_PROGRAM_MISSING ... has no generated server renderer`. Nothing re-derives
 * the descriptor on a component edit, so the failure is sticky until an
 * unrelated route/island event or a restart — the CI failure #1827 recorded.
 *
 * The assertion is the PRODUCT behaviour, over real HTTP against a real Vite
 * dev server: a broken edit answers 500 (never stale success), the revert
 * answers 200 with the page again, and the error is never the degraded
 * host-renderer diagnostic.
 */
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ViteDevServer } from 'vite';
import { openElement } from '../src/vite/app-vite.ts';

const FIXTURE_DIR = join(
  import.meta.dirname!,
  '../__test_fixtures__/dev-descriptor-rescan-recovery',
);

/** The compiled page root the route renders through its host producer. */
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
      <h1>dev-descriptor-rescan notes</h1>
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
  head: { title: 'dev descriptor rescan recovery' },
  props({ data }: PagePropsContext<NotesData>) {
    return {
      rows: data?.rows ?? [],
      countText: \`count=\${data?.count ?? 0}\`,
    };
  },
});
`;

const COMPONENT_PATH = join(FIXTURE_DIR, 'app/components/page-notes-index.tsx');
const ROUTE_PATH = join(FIXTURE_DIR, 'app/routes/notes/index.tsx');

function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of [
    'app/routes/notes',
    'app/components',
    'app/islands',
    'node_modules/@openelement',
  ]) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeFileSync(join(FIXTURE_DIR, 'index.html'), '<html><body></body></html>', 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/components/page-notes-index.tsx'), NOTES_PAGE_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/notes/index.tsx'), NOTES_ROUTE_TSX, 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({
      name: 'dev-descriptor-rescan-recovery-fixture',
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
  /** Every payload the dev server pushed to clients (full-reload is the rescan signal). */
  hotPayloads: Array<{ type?: string }>;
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
    close: async () => {
      await server.close();
    },
  };
}

interface PageResponse {
  status: number;
  body: string;
}

async function getPage(handle: DevHandle, path: string): Promise<PageResponse> {
  const response = await fetch(`${handle.base}${path}`);
  return { status: response.status, body: await response.text() };
}

async function waitForBrokenPage(handle: DevHandle): Promise<PageResponse> {
  const deadline = Date.now() + 10_000;
  let last: PageResponse = { status: 200, body: '' };
  while (Date.now() < deadline) {
    last = await getPage(handle, '/notes');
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
    last = await getPage(handle, '/notes');
    if (last.status === 200 && last.body.includes('dev-descriptor-rescan notes')) return last;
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
  '#1827: dev recovers after a broken generated page component is reverted',
  // Booting a real dev server plus two watcher round-trips: the router project's
  // 60 s default leaves too little headroom on a loaded CI runner, so this test
  // owns an explicit budget.
  { timeout: 120_000 },
  async () => {
    const initial = await getPage(handle, '/notes');
    expect(initial.status, 'GET /notes before the edit').toBe(200);
    expect(initial.body).toContain('dev-descriptor-rescan notes');
    expect(initial.body).toContain('count=1');

    // 1. The author breaks the page component (the CI cell appends exactly this
    //    kind of transient syntax error), then edits the ROUTE. The route edit
    //    schedules the debounced descriptor rescan; when it runs it re-reads the
    //    page component, which is still broken at that moment.
    writeFileSync(COMPONENT_PATH, `${NOTES_PAGE_TSX}\nexport const __devBroken = ;\n`, 'utf8');
    writeFileSync(
      ROUTE_PATH,
      NOTES_ROUTE_TSX.replace("title: 'Seed note one'", "title: 'Seed note two'"),
      'utf8',
    );

    // The rescan announces itself with a full reload; wait for it before touching
    // the component again, so the degradation window is deterministic (no race
    // against the rescan timer).
    const rescanDeadline = Date.now() + 10_000;
    while (!handle.hotPayloads.some((payload) => payload.type === 'full-reload')) {
      if (Date.now() > rescanDeadline)
        throw new Error('timed out waiting for the descriptor rescan');
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
    }

    // 2. A broken edit surfaces as a server error — never as stale success and
    //    never as the degraded host-renderer error. (The watcher may need a beat
    //    to deliver the change, so poll like the CI cell's own 500 probe.)
    const broken = await waitForBrokenPage(handle);
    expect(broken.status, 'GET /notes while the page component is broken').toBe(500);

    // 3. Revert ONLY the page component, exactly like the #1827 harness: no route
    //    or island edit follows, so a component edit is the only invalidation the
    //    dev server receives.
    writeFileSync(COMPONENT_PATH, NOTES_PAGE_TSX, 'utf8');

    // 4. The dev server must recover: the next render is the page again.
    const recovered = await waitForRecovery(handle);
    expect(recovered.body).toContain('dev-descriptor-rescan notes');
    // Recovery came from the component-edit invalidation alone: no second
    // descriptor rescan (a rescan would announce itself with another full
    // reload), which is what makes the pre-fix state permanent.
    expect(handle.hotPayloads.filter((payload) => payload.type === 'full-reload')).toHaveLength(1);

    // The reverted route content is served by the descriptor the rescan published
    // while the component was broken; the route edit itself is not reverted, so
    // the served document reflects the re-scanned route.
    expect(recovered.body).toContain('count=1');
  },
);
