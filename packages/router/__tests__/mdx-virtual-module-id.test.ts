/**
 * DUP-08 — ONE spelling of the MDX virtual module id.
 *
 * `plugin-mdx` remaps every resolved `.mdx` route to a virtual `.tsx` module id.
 * The spelling was written in three places (the plugin, the component-declaration
 * reader, and raw literals in the dev watcher), so the resolver, the loader, the
 * watcher and the declared-tag scan could drift apart with no compiler help.
 *
 * This suite pins the protocol: the constructor and the parser invert each
 * other; the `open:mdx` plugin's `resolveId`/`load`/`transform` and the watcher
 * use the ONE module (a structural guard rejects a private literal anywhere
 * else in the Router package); and the plugin produces the canonical id.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import {
  MDX_VIRTUAL_MODULE_PREFIX,
  MDX_VIRTUAL_MODULE_SUFFIX,
  mdxVirtualModuleId,
  mdxVirtualSourcePath,
} from '../src/vite/internal/mdx-virtual-module.ts';
import { mdxPlugin } from '../src/vite/plugin-mdx.ts';

const REPO_ROOT = new URL('../../../', import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), 'oe-mdx-virtual-id-'));

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

test('the constructor and the parser invert each other for every path shape', () => {
  const paths = [
    '/app/routes/index.mdx',
    '/app/routes/docs/getting-started.mdx',
    '/repo with spaces/app/routes/a.mdx',
    'C:/app/routes/windows.mdx',
    '/app/routes/.hidden.mdx',
  ];
  for (const path of paths) {
    const id = mdxVirtualModuleId(path);
    expect(id.startsWith(MDX_VIRTUAL_MODULE_PREFIX)).toBe(true);
    expect(id.endsWith(MDX_VIRTUAL_MODULE_SUFFIX)).toBe(true);
    expect(mdxVirtualSourcePath(id)).toBe(path);
  }
});

test('the parser answers undefined for anything that is not the protocol id', () => {
  const rejected = [
    '/app/routes/index.mdx',
    '\0open-mdx:/app/routes/index.mdx',
    '\0open-mdx:/app/routes/index.mdx.ts',
    '\0other-virtual:/app/routes/index.mdx.tsx',
    'open-mdx:/app/routes/index.mdx.tsx',
    '',
  ];
  for (const id of rejected) expect(mdxVirtualSourcePath(id)).toBeUndefined();
});

test('the open:mdx plugin builds and reads the canonical id through the ONE module', async () => {
  const file = join(scratch, 'routes', 'docs', 'intro.mdx');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '# Intro\n', 'utf8');
  const plugin = mdxPlugin({ routesDir: 'app/routes' });
  const canonical = mdxVirtualModuleId(file);

  const context = {
    resolve: () => Promise.resolve({ id: file }),
  };
  const resolved = await (
    plugin.resolveId as (
      this: typeof context,
      id: string,
      importer?: string,
    ) => Promise<string | null>
  ).call(context, './docs/intro.mdx');
  expect(resolved).toBe(canonical);
  // The id round-trips to the real authored path the loader reads.
  expect(mdxVirtualSourcePath(resolved!)).toBe(file);
  const loaded = await (plugin.load as (this: unknown, id: string) => Promise<string | null>).call(
    {},
    resolved!,
  );
  expect(loaded).toContain('# Intro');
  // A non-protocol id is not this plugin's module.
  expect(
    await (plugin.load as (this: unknown, id: string) => Promise<string | null>).call({}, file),
  ).toBeNull();
  // The transform answers null for a foreign id (never a lowering attempt).
  expect(
    await (
      plugin.transform as (
        this: unknown,
        code: string,
        id: string,
      ) => Promise<{ code: string } | null>
    ).call({}, 'ignored', '/app/routes/plain.tsx'),
  ).toBeNull();
});

/** Every production source file under a directory (recursive). */
function sourceFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(path));
    else if (entry.name.endsWith('.ts')) files.push(path);
  }
  return files;
}

test('guard: the virtual-id literal exists in exactly ONE Router source module', () => {
  const routerSrc = join(REPO_ROOT, 'packages/router/src');
  const holders: string[] = [];
  for (const file of sourceFiles(routerSrc)) {
    const relativePath = relative(REPO_ROOT, file);
    const source = readFileSync(file, 'utf8');
    if (source.includes(`'\\0open-mdx:'`)) holders.push(relativePath);
  }
  expect(holders).toEqual(['packages/router/src/vite/internal/mdx-virtual-module.ts']);
});
