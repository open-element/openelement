/**
 * B4-11 — `oe cem` Custom Elements Manifest export contract.
 *
 * Covers the standard CEM envelope, live-only declarations, tag/attributes/
 * properties/events/slots/visibility metadata, `--out`, `--json` and non-TTY
 * non-interactive behavior.
 */
import { afterEach, expect, test } from 'vitest';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCem } from '../src/vite/internal/ssg/cem-compat.ts';

const REPO_ROOT = join(import.meta.dirname!, '..', '..', '..');
const CLI_BIN = join(REPO_ROOT, 'packages', 'router', 'src', 'cli', 'cli.ts');
const cleanup: string[] = [];

afterEach(async () => {
  for (const dir of cleanup.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function createProject(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'oe-cem-'));
  cleanup.push(root);
  for (const [relative, content] of Object.entries(files)) {
    const target = join(root, relative);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return root;
}

interface CliRun {
  code: number;
  stdout: string;
  stderr: string;
}

async function runCli(
  args: readonly string[],
  cwd: string,
  options: { readonly keepStdinOpen?: boolean } = {},
): Promise<CliRun> {
  const child = spawn(process.execPath, [CLI_BIN, ...args], { cwd });
  if (!options.keepStdinOpen) child.stdin?.end();
  const [out, err] = await Promise.all([
    Array.fromAsync(child.stdout),
    Array.fromAsync(child.stderr),
  ]);
  const code = await new Promise<number>((resolve) => {
    child.once('exit', (value) => resolve(value ?? -1));
  });
  return {
    code,
    stdout: Buffer.concat(out).toString(),
    stderr: Buffer.concat(err).toString(),
  };
}

interface CemDeclarationLike {
  kind: string;
  customElement?: boolean;
  name: string;
  tagName: string;
  status: string;
  privacy: string;
  attributes: Array<Record<string, unknown>>;
  members: Array<Record<string, unknown>>;
  properties: Array<Record<string, unknown>>;
  events: Array<{ name: string; type: { text: string } }>;
  slots: Array<{ name: string; description?: string }>;
  openElement: Record<string, unknown>;
}

interface CemModuleLike {
  kind: string;
  path: string;
  declarations: CemDeclarationLike[];
  exports: Array<{
    kind: string;
    name: string;
    declaration: { name: string; module: string };
  }>;
}

interface CemManifestLike {
  schemaVersion: string;
  packageName?: string;
  version?: string;
  modules: CemModuleLike[];
}

function cemProjectFiles(): Record<string, string> {
  return {
    'package.json': JSON.stringify({
      name: 'cem-fixture',
      version: '1.2.3',
      private: true,
      type: 'module',
    }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';
export default { plugins: [...openElement()] };
`,
    'app/components/counter-card.tsx': `import { signal } from '@openelement/element';
import './counter-card.css';
export default function CounterCard({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
    'app/components/counter-card.css': '.counter { color: red; }',
    'app/components/hero-panel.tsx': `import { signal, useFormInternals } from '@openelement/element';
import './hero-panel.css';
export const openElement = {
  root: 'shadow',
  properties: { label: { attribute: 'label', reflect: true } },
};
export default function HeroPanel(props: { label: string }) {
  const internals = useFormInternals();
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <slot name="title"></slot>
      <slot></slot>
      <input value={props.label} onInput={() => internals.setFormValue(props.label)} />
      <button type="button" onClick={() => count.value++}>{count.value}</button>
    </template>
  );
}
`,
    'app/components/hero-panel.css': '.hero { color: blue; }',
    'app/components/static-card.tsx': `export default function StaticCard({ title }: { title: string }) {
  return <article>{title}</article>;
}
`,
    'app/components/internal/secret-widget.tsx': `import { signal } from '@openelement/element';
export default function SecretWidget() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
    'app/routes/index.tsx': `export default function HomePage() { return <main>home</main>; }\n`,
  };
}

test('cem --out emits a standard CEM with live components, attributes, properties, events and slots', async () => {
  const root = await createProject(cemProjectFiles());
  const run = await runCli(['cem', '--out', 'generated/custom-elements.json'], root);
  expect(run.code, run.stderr).toBe(0);
  expect(run.stdout).toContain('Wrote generated/custom-elements.json');
  const manifest = JSON.parse(
    await readFile(join(root, 'generated/custom-elements.json'), 'utf8'),
  ) as CemManifestLike;
  expect(manifest.schemaVersion).toBe('1.0.0');
  expect(manifest.packageName).toBe('cem-fixture');
  expect(manifest.version).toBe('1.2.3');
  const parsed = parseCem(JSON.stringify(manifest));
  expect(parsed.success, JSON.stringify(parsed.errors)).toBe(true);

  const byPath = new Map(manifest.modules.map((module) => [module.path, module]));
  expect([...byPath.keys()].sort()).toEqual([
    'app/components/counter-card.tsx',
    'app/components/hero-panel.tsx',
    'app/components/internal/secret-widget.tsx',
  ]);
  expect(byPath.has('app/components/static-card.tsx')).toBe(false);

  const counterModule = byPath.get('app/components/counter-card.tsx')!;
  expect(counterModule.kind).toBe('javascript-module');
  expect(counterModule.exports).toContainEqual({
    kind: 'custom-element-definition',
    name: 'counter-card',
    declaration: { name: 'CounterCard', module: 'app/components/counter-card.tsx' },
  });
  const counter = counterModule.declarations[0]!;
  expect(counter).toMatchObject({
    kind: 'custom-element',
    customElement: true,
    name: 'CounterCard',
    tagName: 'counter-card',
    status: 'public',
    privacy: 'public',
  });
  expect(counter.attributes).toEqual([
    {
      name: 'start',
      fieldName: 'start',
      type: { text: 'number' },
      default: '0',
    },
  ]);
  expect(counter.members).toEqual([
    expect.objectContaining({
      kind: 'field',
      name: 'start',
      type: { text: 'number' },
      privacy: 'public',
      default: '0',
    }),
  ]);
  expect(counter.properties).toEqual([
    expect.objectContaining({
      kind: 'field',
      name: 'start',
      type: { text: 'number' },
    }),
  ]);
  expect(counter.events).toEqual([{ name: 'click', type: { text: 'MouseEvent' } }]);
  expect(counter.slots).toEqual([]);
  expect(counter.openElement).toMatchObject({
    liveness: 'live',
    rootMode: 'light',
    defaultHydrate: 'load',
    formAssociated: false,
    styles: ['./counter-card.css'],
    visibility: 'public',
    status: 'public',
  });

  const heroModule = byPath.get('app/components/hero-panel.tsx')!;
  const hero = heroModule.declarations[0]!;
  expect(hero).toMatchObject({
    name: 'HeroPanel',
    tagName: 'hero-panel',
    status: 'public',
  });
  expect(hero.attributes).toEqual([
    expect.objectContaining({
      name: 'label',
      fieldName: 'label',
      type: { text: 'string' },
      reflects: true,
    }),
  ]);
  expect(hero.members).toEqual([
    expect.objectContaining({
      kind: 'field',
      name: 'label',
      type: { text: 'string' },
      privacy: 'public',
      reflects: true,
    }),
  ]);
  expect(hero.properties).toEqual([expect.objectContaining({ name: 'label' })]);
  expect(hero.events.map((event) => event.name).sort()).toEqual(['click', 'input']);
  expect(hero.slots.map((slot) => slot.name)).toEqual(['', 'title']);
  expect(hero.openElement).toMatchObject({
    liveness: 'live',
    rootMode: 'shadow-open',
    defaultHydrate: 'load',
    formAssociated: true,
    styles: ['./hero-panel.css'],
    sidecar: true,
  });

  const internalModule = byPath.get('app/components/internal/secret-widget.tsx')!;
  const internal = internalModule.declarations[0]!;
  expect(internal).toMatchObject({
    name: 'SecretWidget',
    status: 'internal',
    privacy: 'private',
  });
  expect(internal.openElement).toMatchObject({
    visibility: 'internal',
    status: 'internal',
  });
});

test('cem --json prints the manifest to stdout and writes the default custom-elements.json', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'cem-json', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';
export default { plugins: [...openElement()] };
`,
    'app/components/counter-card.tsx': `import { signal } from '@openelement/element';
export default function CounterCard() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
  });
  const run = await runCli(['cem', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  expect(run.stderr).toBe('');
  expect(run.stdout.trimStart().startsWith('{')).toBe(true);
  const manifest = JSON.parse(run.stdout) as CemManifestLike;
  expect(manifest.schemaVersion).toBe('1.0.0');
  expect(manifest.modules).toHaveLength(1);
  expect(manifest.modules[0]!.declarations[0]).toMatchObject({
    tagName: 'counter-card',
    events: [{ name: 'click', type: { text: 'MouseEvent' } }],
  });
  await expect(access(join(root, 'custom-elements.json'), constants.F_OK)).resolves.toBeUndefined();
  const written = JSON.parse(
    await readFile(join(root, 'custom-elements.json'), 'utf8'),
  ) as CemManifestLike;
  expect(written).toEqual(manifest);
});

test('cem --json never waits on stdin under non-TTY input', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'cem-tty', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';
export default { plugins: [...openElement()] };
`,
    'app/components/counter-card.tsx': `import { signal } from '@openelement/element';
export default function CounterCard() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`,
  });
  const run = await Promise.race([
    runCli(['cem', '--json', '--out', 'custom-elements.json'], root, {
      keepStdinOpen: true,
    }),
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('oe cem hung waiting for stdin')), 15_000),
    ),
  ]);
  expect(run.code, run.stderr).toBe(0);
  expect(JSON.parse(run.stdout)).toHaveProperty('schemaVersion', '1.0.0');
});

test('cem extracts AST properties when standalone generated-element compile declines', async () => {
  const root = await createProject({
    'package.json': JSON.stringify({ name: 'cem-ast-fallback', private: true, type: 'module' }),
    'vite.config.ts': `import { openElement } from '@openelement/router/vite';
export default { plugins: [...openElement()] };
`,
    'app/components/anonymous-probe.tsx': `import { signal } from '@openelement/element';
export default function ({ label = 'hello' }: { label?: string }) {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{label}{count.value}</button>;
}
`,
  });
  const run = await runCli(['cem', '--json'], root);
  expect(run.code, run.stderr).toBe(0);
  const manifest = JSON.parse(run.stdout) as CemManifestLike;
  const declaration = manifest.modules[0]?.declarations[0];
  expect(declaration).toBeDefined();
  expect(declaration!.properties).toEqual([
    expect.objectContaining({ name: 'label', type: { text: 'string' }, default: "'hello'" }),
  ]);
  expect(declaration!.attributes).toEqual([
    expect.objectContaining({
      name: 'label',
      fieldName: 'label',
      type: { text: 'string' },
      default: "'hello'",
    }),
  ]);
});
