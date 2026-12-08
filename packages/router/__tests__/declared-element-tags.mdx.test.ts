/**
 * The declared-tag scan's `.mdx` branch, at unit level — the writer-to-reader
 * hand-off that only the end-to-end static build covered before.
 *
 * The chain under test:
 *
 * - WRITER: `mdxToCompiledPageSource` (plugin-mdx-lower.ts) lowers an `.mdx`
 *   route to a page module whose sidecar pins its tag
 *   (`defineIslandConfig({ tag: '<tag>', root: 'shadow' })`), derived from the
 *   route-RELATIVE path when a routes dir is given and from the file name
 *   otherwise.
 * - SLOT: `publishMdxScanLowering` / `mdxScanLowering` (plugin-mdx-scan-hook.ts)
 *   — one owner-keyed, replaceable registration per module instance (audit
 *   RK-07). The real publisher is `mdxPlugin()`; a build that composes no
 *   open:mdx plugin leaves it empty.
 * - READER: `scanDeclaredElementTags` (internal/ssg/declared-element-tags.ts)
 *   reads the LOWERED text — it never re-derives the tag — and keys the map by
 *   the virtual module id `<route>.tsx` through `stableModuleId`.
 *
 * The rows:
 *
 * - X1 consumer form, writer to reader: the real lowering through the slot;
 * - X2 a nested route follows its route-relative path;
 * - X3 the same route with no routes dir — the scan forwards what it is given;
 * - X4 no open:mdx plugin composed: reported (a note), never a silent drop;
 * - X5 a lowered module with no readable tag: reported, never a silent drop;
 * - X6 a route path that exists but cannot be read as a file: reported.
 *
 * X5 and X6 pin the scan module's own contract for a module whose sidecar
 * cannot be read or parsed: it "contributes nothing and is REPORTED (a note,
 * never a silent drop)". Both were RED when written — the branch dropped each
 * case without a note, and the build then failed later without naming the
 * sidecar.
 */
import { statSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve as resolvePath } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
// A static import of the lowering is legal in a test (the optional-peer guard
// scans `src/` only, and this file resolves `marked` for itself).
import { mdxToCompiledPageSource } from '../src/vite/plugin-mdx-lower.ts';
import type { MdxScanLower } from '../src/vite/plugin-mdx-scan-hook.ts';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';

const roots: string[] = [];

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function write(root: string, path: string, source: string): Promise<void> {
  const file = join(root, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, source);
}

/** A temp root holding one static-Markdown `.mdx` route at `route`. */
async function routeRoot(route: string): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'oe-declared-tags-mdx-'));
  roots.push(root);
  await write(root, route, STATIC_MARKDOWN);
  return root;
}

/** Relative-specifier resolver double (production resolution is the bundler's). */
function resolverFor(): ModuleWalkResolver {
  const extensions = ['.tsx', '.ts', '.jsx', '.js'];
  const probe = (base: string): string | undefined => {
    const candidates = extname(base) ? [base] : extensions.map((extension) => base + extension);
    for (const candidate of candidates) {
      try {
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // keep probing
      }
    }
    return undefined;
  };
  return {
    resolve(specifier: string, importer?: string) {
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const id = probe(resolvePath(dirname(importer), specifier));
      return Promise.resolve(id === undefined ? null : { id });
    },
  };
}

/**
 * The consumer form of the one real publisher (`mdxPlugin()`): the slot's
 * contract is a Promise, the lowering itself is synchronous.
 */
const realLowering: MdxScanLower = (source, file, routesDir) =>
  Promise.resolve(mdxToCompiledPageSource(source, file, routesDir));

/**
 * Fresh module instances for one test. The slot is a process-level registration
 * owned by whichever publisher is active, so every test starts from a fresh
 * module instance and publishes its own owner; the scan is imported after the
 * reset to bind that same fresh slot.
 */
async function freshScan(lower: MdxScanLower | undefined) {
  vi.resetModules();
  const hook = await import('../src/vite/plugin-mdx-scan-hook.ts');
  const scan = await import('../src/vite/internal/ssg/declared-element-tags.ts');
  if (lower !== undefined) hook.publishMdxScanLowering({}, lower);
  return scan.scanDeclaredElementTags;
}

/** Static Markdown only: no line starts with `import`/`export` (the lowering fails closed on those). */
const STATIC_MARKDOWN =
  '# MDX route page\n\nAuthored in **MDX** with a [link](/about) and `code`.\n';

const ROUTE = 'app/routes/mdx-page.mdx';
/** The key the page classifier looks up: the virtual module id, root-relative (no workspace root). */
const ROUTE_KEY = 'app/routes/mdx-page.mdx.tsx';
const NESTED_ROUTE = 'app/routes/docs/getting-started.mdx';
const NESTED_ROUTE_KEY = 'app/routes/docs/getting-started.mdx.tsx';

test('X1 — consumer form, writer to reader: the real lowering hands its sidecar tag to the scan', async () => {
  const root = await routeRoot(ROUTE);
  const scan = await freshScan(realLowering);

  const scanned = await scan({
    root,
    resolve: resolverFor(),
    seeds: [join(root, ROUTE)],
    routesDir: join(root, 'app/routes'),
  });

  expect([...scanned.tags.entries()]).toEqual([[ROUTE_KEY, 'mdx-page']]);
  expect(scanned.notes).toEqual([]);
});

test('X2 — a nested route follows its route-relative path', async () => {
  const root = await routeRoot(NESTED_ROUTE);
  const scan = await freshScan(realLowering);

  const scanned = await scan({
    root,
    resolve: resolverFor(),
    seeds: [join(root, NESTED_ROUTE)],
    routesDir: join(root, 'app/routes'),
  });

  expect([...scanned.tags.entries()]).toEqual([[NESTED_ROUTE_KEY, 'docs-getting-started']]);
  expect(scanned.notes).toEqual([]);
});

test('X3 — the same nested route with no routes dir: the scan forwards what it is given', async () => {
  const root = await routeRoot(NESTED_ROUTE);
  const scan = await freshScan(realLowering);

  // No routes dir is passed, so the lowering derives the tag from the file
  // name alone. A scan that re-derived the tag from the route-relative path
  // would answer X2's spelling here instead.
  const scanned = await scan({
    root,
    resolve: resolverFor(),
    seeds: [join(root, NESTED_ROUTE)],
  });

  expect([...scanned.tags.entries()]).toEqual([[NESTED_ROUTE_KEY, 'getting-started']]);
  expect(scanned.notes).toEqual([]);
});

test('X4 — no open:mdx plugin composed: reported, never a silent drop', async () => {
  const root = await routeRoot(ROUTE);
  const mdxFile = join(root, ROUTE);
  const scan = await freshScan(undefined);

  const scanned = await scan({
    root,
    resolve: resolverFor(),
    seeds: [mdxFile],
    routesDir: join(root, 'app/routes'),
  });

  expect(scanned.tags.size).toBe(0);
  expect(scanned.notes).toEqual([
    expect.objectContaining({ code: 'OE_DECLARED_TAG_MDX_PLUGIN_NOT_COMPOSED', file: mdxFile }),
  ]);
});

test('X5 — a lowered .mdx module with no readable tag is reported, never silently dropped', async () => {
  const root = await routeRoot(ROUTE);
  const mdxFile = join(root, ROUTE);
  // A composed lowering whose module carries no `tag` — the one fact this
  // scan admits from a lowered `.mdx` route.
  const scan = await freshScan(() =>
    Promise.resolve(
      "export const openElement = defineIslandConfig({ root: 'shadow' });\n" +
        'export default function Page() {\n  return <main>x</main>;\n}\n',
    ),
  );

  const scanned = await scan({
    root,
    resolve: resolverFor(),
    seeds: [mdxFile],
    routesDir: join(root, 'app/routes'),
  });

  expect(scanned.tags.size).toBe(0);
  expect(
    scanned.notes,
    'a lowered .mdx module with no readable tag is dropped silently; the module contract says a note, never a silent drop',
  ).toEqual([
    expect.objectContaining({ code: 'OE_DECLARED_TAG_SIDECAR_UNREADABLE', file: mdxFile }),
  ]);
});

test('X6 — an .mdx route path that cannot be read as a file is reported, never silently dropped', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-declared-tags-mdx-'));
  roots.push(root);
  // The route path EXISTS (the seed filter keeps it) but is a directory. The
  // walk lists it and never reads it (`.mdx` is not in its source-file set), so
  // the scan's own read of the route is what fails.
  const broken = join(root, 'app/routes/broken.mdx');
  await mkdir(broken, { recursive: true });
  const scan = await freshScan(realLowering);

  const scanned = await scan({
    root,
    resolve: resolverFor(),
    seeds: [broken],
    routesDir: join(root, 'app/routes'),
  });

  expect(scanned.tags.size).toBe(0);
  expect(
    scanned.notes,
    'an .mdx route path that exists but cannot be read is dropped silently; the module contract says a note, never a silent drop',
  ).toEqual([
    expect.objectContaining({ code: 'OE_DECLARED_TAG_SIDECAR_UNREADABLE', file: broken }),
  ]);
});
