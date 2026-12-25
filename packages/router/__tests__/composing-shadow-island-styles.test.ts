/**
 * Composing SSR shadow island stylesheets (B2-05).
 *
 * A server-rendered shadow island that composes a cross-module function
 * component cannot be proven by the single-module island scan before recipe
 * resolution. Once `refreshGeneratedElementHostIdentities` proves the cross-
 * module compile emits a DSD host producer, the deferred shadow stylesheet is
 * admitted and delivered as the canonical marked `<link data-oe-static-styles>`
 * inside `<template shadowrootmode="open">`. A composing shadow island that
 * still has no DSD producer after refresh fails closed with
 * `OE_ISLAND_STYLE_SHADOW_UNWIRED`.
 */
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { buildApp } from '../src/vite/index.ts';

const REPO_ROOT = join(import.meta.dirname, '../../..');
const require = createRequire(import.meta.url);

async function createApp(files: Record<string, string>): Promise<{
  root: string;
  cleanup: () => Promise<void>;
}> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-composing-shadow-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const target = join(dir, rel);
      await mkdir(join(target, '..'), { recursive: true });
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
      await realpath(dirname(require.resolve('vite/package.json'))),
      join(dir, 'node_modules/vite'),
      'dir',
    );
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return { root: dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('a composing SSR shadow island with a proven DSD producer emits its stylesheet in the DSD template', async () => {
  const { root, cleanup } = await createApp({
    'package.json': JSON.stringify({ name: 'composing-shadow-app', private: true, type: 'module' }),
    'vite.config.js': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', layout: false })],
};
`,
    'app/components/child-badge.tsx': `export function ChildBadge(props: { label: string }) {
  return <span class="badge-text">{props.label}</span>;
}
`,
    'app/islands/profile-card.css': `.card-shell { color: rgb(12, 34, 56); }\n`,
    'app/islands/profile-card.tsx': `import { defineIslandConfig } from '@openelement/router';
import { ChildBadge } from '../components/child-badge.tsx';

export const openElement = defineIslandConfig({
  root: 'shadow',
  ssr: true,
  dsd: true,
  hydrate: 'idle',
  styles: ['./profile-card.css'],
  properties: { label: { default: 'Active' } },
});

export default function ProfileCard(props: { label: string }) {
  return (
    <section class="card-shell">
      <ChildBadge label={props.label} />
    </section>
  );
}
`,
    'app/routes/index.tsx': `import { definePage } from '@openelement/router';
import '../islands/profile-card.tsx';

export function HomePage() {
  return (
    <main>
      <profile-card label="Verified"></profile-card>
    </main>
  );
}

export default definePage(HomePage, { head: { title: 'Composing Shadow' } });
`,
  });

  try {
    await buildApp({ root, logLevel: 'silent' });
    const html = await readFile(join(root, 'dist-public/index.html'), 'utf8');
    expect(html).toContain('<profile-card');
    expect(html).toContain('<template shadowrootmode="open">');
    expect(html).toContain('Verified');
    const linkMatch = html.match(
      /<link\s+rel="stylesheet"\s+href="(\/client\/assets\/[^"]+\.css)"[^>]*data-oe-static-styles/,
    );
    expect(linkMatch, 'DSD template must declare the marked shadow stylesheet link').not.toBeNull();
    const css = await readFile(join(root, 'dist-public', linkMatch![1]!.slice(1)), 'utf8');
    expect(css).toContain('.card-shell');
    expect(css).toMatch(/#0c2238|rgb\(12,\s*34,\s*56\)/i);
  } finally {
    await cleanup();
  }
}, 45_000);

test('a composing SSR shadow island without a resolvable DSD producer still fails closed with OE_ISLAND_STYLE_SHADOW_UNWIRED', async () => {
  const { root, cleanup } = await createApp({
    'package.json': JSON.stringify({ name: 'unwired-shadow-app', private: true, type: 'module' }),
    'vite.config.js': `import { openElement } from '@openelement/router/vite';
export default {
  plugins: [...openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', layout: false })],
};
`,
    'app/islands/broken-card.css': `.card-shell { color: red; }\n`,
    'app/islands/broken-card.tsx': `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'shadow',
  ssr: true,
  dsd: true,
  hydrate: 'idle',
  styles: ['./broken-card.css'],
});

export default function BrokenCard() {
  return <section class="card-shell"><MissingChild /></section>;
}
`,
    'app/routes/index.tsx': `import { definePage } from '@openelement/router';
import '../islands/broken-card.tsx';

export function HomePage() {
  return <main><broken-card></broken-card></main>;
}

export default definePage(HomePage, { head: { title: 'Broken Shadow' } });
`,
  });

  try {
    let caught: unknown;
    try {
      await buildApp({ root, logLevel: 'silent' });
    } catch (error) {
      caught = error;
    }
    expect(caught, 'buildApp must fail closed').toBeInstanceOf(Error);
    // Walk both `cause` and Rolldown's `errors` array to read the producer code.
    const codes: string[] = [];
    const queue: unknown[] = [caught];
    const seen = new Set<unknown>();
    while (queue.length > 0) {
      const cursor = queue.shift();
      if (!cursor || typeof cursor !== 'object' || seen.has(cursor)) continue;
      seen.add(cursor);
      if ('code' in cursor && typeof cursor.code === 'string') codes.push(cursor.code);
      if ('cause' in cursor) queue.push(cursor.cause);
      if ('errors' in cursor && Array.isArray(cursor.errors)) queue.push(...cursor.errors);
    }
    expect(codes).toContain('OE_ISLAND_STYLE_SHADOW_UNWIRED');
  } finally {
    await cleanup();
  }
}, 45_000);
