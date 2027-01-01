import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createBuilder } from 'vite';
import { openElement } from '../src/vite/index.ts';
import type { OpenElementOptions } from '../src/types.ts';
import type { BuildLedger } from '../src/types.ts';

export interface MiniAppOptions {
  includeForm?: boolean;
  includeStaticShell?: boolean;
  include404?: boolean;
}

async function write(root: string, relative: string, content: string): Promise<void> {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
}

const MY_COUNTER = `import { ref, signal } from '@openelement/element';
import './my-counter.css';

export default function MyCounter() {
  const count = signal(0);
  const incBtn = ref<HTMLButtonElement>();
  return (
    <div class="counter">
      <button type="button" aria-label="Decrease count" onClick={() => count.value--}>-</button>
      <output aria-live="polite">{count.value}</output>
      <button ref={incBtn} type="button" aria-label="Increase count" onClick={() => count.value++}>+</button>
      <button
        type="button"
        aria-label="Reset count"
        disabled={count.value === 0}
        onClick={() => {
          count.value = 0;
          incBtn.current?.focus();
        }}
      >
        Reset
      </button>
    </div>
  );
}
`;

const LIVE_TIMER = `import { effect, signal } from '@openelement/element';

export default function LiveTimer() {
  const elapsed = signal('0.0');
  const paused = signal(false);
  effect(() => {
    if (paused.value) return;
    const id = setInterval(() => {
      elapsed.value = (performance.now() / 1000).toFixed(1);
    }, 100);
    return () => clearInterval(id);
  });
  return (
    <div class="timer">
      <span role="timer">{elapsed.value} seconds</span>
      <button type="button" onClick={() => { paused.value = !paused.value; }}>
        {paused.value ? 'Resume' : 'Pause'}
      </button>
    </div>
  );
}
`;

const SITE_SHELL = `export default function SiteShell(props: { children: unknown }) {
  return <div class="site-shell">{props.children}</div>;
}
`;

const FORM_PAGE = `import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext, PageProps } from '@openelement/router';

export async function action(ctx: ActionContext) {
  const data = await ctx.formData();
  await new Promise((resolve) => setTimeout(resolve, 80));
  const name = String(data.get('name') ?? '').trim();
  if (!name) return fail(422, { error: 'Name is required' });
  return redirect('/done');
}

export default function FormPage({ actionData }: PageProps<unknown, { error?: string }>) {
  return (
    <main>
      <h1>Form</h1>
      <div data-oe-morph-ignore="keep">Preserved widget</div>
      {actionData?.error ? <p role="alert">{actionData.error}</p> : null}
      <Form enhance action="/form" method="post" id="demo-form">
        <label for="name">Name</label>
        <input id="name" name="name" />
        <button id="submit-btn" type="submit">Submit</button>
      </Form>
    </main>
  );
}

export const head = { title: 'Form' };
`;

/** Write a full Beta 4 mini-app fixture into `root`. */
export async function writeMiniApp(root: string, options: MiniAppOptions = {}): Promise<void> {
  await write(
    root,
    'package.json',
    `${JSON.stringify({ name: 'oe-mini-app', private: true, type: 'module' }, null, 2)}\n`,
  );
  await write(root, 'public/robots.txt', 'User-agent: *\n');
  await write(
    root,
    'app/head.tsx',
    `export default [{ meta: { name: 'color-scheme', content: 'light dark' } }];\n`,
  );
  await write(root, 'app/components/my-counter.css', 'my-counter { display: inline-block; }\n');
  await write(root, 'app/components/my-counter.tsx', MY_COUNTER);
  await write(root, 'app/components/live-timer.tsx', LIVE_TIMER);
  if (options.includeStaticShell) {
    await write(root, 'app/components/site-shell.tsx', SITE_SHELL);
  }
  const shellImport = options.includeStaticShell
    ? `import SiteShell from '../components/site-shell';\n`
    : '';
  const inner = `
      <h1>Home</h1>
      <MyCounter />
      <LiveTimer hydrate="only" />`;
  const indexBody = options.includeStaticShell
    ? `<SiteShell><main>${inner}\n    </main></SiteShell>`
    : `<main>${inner}\n    </main>`;
  await write(
    root,
    'app/routes/index.tsx',
    `import MyCounter from '../components/my-counter';
import LiveTimer from '../components/live-timer';
${shellImport}export default function HomePage() {
  return (${indexBody});
}

export const head = { title: 'Home title', description: 'Home description' };
`,
  );
  await write(
    root,
    'app/routes/about.tsx',
    `export default function AboutPage() {
  return <main><h1>About</h1><p>Static page with zero JavaScript.</p></main>;
}

export const head = { title: 'About', description: 'About description' };
`,
  );
  await write(
    root,
    'app/routes/api/ping.ts',
    `export default function ping() {
  return Response.json({ pong: true, framework: 'openElement' });
}
`,
  );
  if (options.includeForm) {
    await write(root, 'app/routes/form.tsx', FORM_PAGE);
    await write(
      root,
      'app/routes/done.tsx',
      `export default function DonePage() {
  return <main><h1>Done</h1><p>Saved!</p></main>;
}

export const head = { title: 'Done' };
`,
    );
  }
  if (options.include404) {
    await write(
      root,
      'app/routes/404.tsx',
      `export default function NotFoundPage() {
  return <main><h1>404</h1><p>No page matches this address.</p></main>;
}

export const head = { title: '404 — Not Found' };
`,
    );
  }
}

/** Create a fresh temporary project root. */
export function createTempRoot(prefix = 'oe-router-test-'): Promise<string> {
  return mkdtemp(path.join(tmpdir(), prefix));
}

/** Remove a temporary project root. */
export async function removeTempRoot(root: string): Promise<void> {
  await rm(root, { recursive: true, force: true });
}

/** Build a mini-app through the real Vite 8 builder and capture its ledger. */
export async function buildMiniApp(
  root: string,
  options: OpenElementOptions = {},
): Promise<BuildLedger> {
  let captured: BuildLedger | null = null;
  const adapters = [
    ...(options.adapters ?? []),
    {
      name: 'capture-ledger',
      onBuildComplete(ledger: BuildLedger): void {
        captured = ledger;
      },
    },
  ];
  const builder = await createBuilder({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [openElement({ ...options, adapters })],
  });
  await builder.buildApp();
  if (!captured) throw new Error('onBuildComplete did not receive a BuildLedger');
  return captured;
}
