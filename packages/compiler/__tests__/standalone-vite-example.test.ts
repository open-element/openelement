/**
 * Gate for examples/standalone-vite: the only example that is a complete
 * Element + Compiler application with no Router, UI or third-party package
 * dependencies.
 *
 * Copies the example into a scratch project outside the workspace, links the
 * workspace Element and Compiler packages the way an installed project would
 * resolve them, and runs the example's own `vite.config.js` through a real Vite
 * production build. The output assertions pin the compiled custom element:
 * registration, click handler, reactive count text and the bundled Element/
 * Compiler runtime, rather than left as external imports. A browser click
 * against packed candidate tarballs remains a manual acceptance step; this
 * gate fails CI on a broken compiler or Element integration before any release.
 */
import { readFile, readdir, mkdir, mkdtemp, cp, realpath, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { build } from 'vite';

const REPO_ROOT = join(import.meta.dirname, '../../..');
const EXAMPLE = join(REPO_ROOT, 'examples/standalone-vite');
const require = createRequire(import.meta.url);

async function prepareExample(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  // Resolve the temp root so Vite and the compiler see the same module ids on
  // platforms where tmpdir() is a symlink (macOS /var -> /private/var).
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-standalone-vite-'));
  const root = join(dir, 'app');
  try {
    await cp(EXAMPLE, root, { recursive: true });
    // Only Element, Compiler and Vite are installed: like a copy of the example
    // outside the checkout, nothing else in the workspace is resolvable.
    await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
    await symlink(
      await realpath(join(REPO_ROOT, 'packages/element')),
      join(root, 'node_modules/@openelement/element'),
      'dir',
    );
    await symlink(
      await realpath(join(REPO_ROOT, 'packages/compiler')),
      join(root, 'node_modules/@openelement/compiler'),
      'dir',
    );
    await symlink(
      await realpath(dirname(require.resolve('vite/package.json'))),
      join(root, 'node_modules/vite'),
      'dir',
    );
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return { root, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('the standalone Vite example builds to a working custom-element bundle', async () => {
  const { root, cleanup } = await prepareExample();
  try {
    // Load the example's own vite.config.js (the @openelement/compiler/vite
    // element() plugin) and run a real production build, exactly as
    // `npm run build` in the example does.
    await build({ root, logLevel: 'silent' });

    const dist = join(root, 'dist');
    const emitted = (await readdir(dist, { recursive: true })).map((path) =>
      path.replaceAll('\\', '/'),
    );
    expect(emitted).toContain('index.html');
    expect(emitted.filter((path) => path.endsWith('.ts') || path.endsWith('.tsx'))).toEqual([]);

    const html = await readFile(join(dist, 'index.html'), 'utf8');
    expect(html).toContain('<proof-counter></proof-counter>');
    // The source entry is replaced by the hashed production module; the raw
    // register.js / TSX graph must not leak into the emitted HTML.
    expect(html).not.toContain('./register.js');
    expect(html).not.toContain('counter.tsx');

    // Inspect the emitted script tag without HTML regex parsing: exactly one
    // module entry, emitted as a hashed Vite asset.
    const scriptStart = html.indexOf('<script');
    expect(scriptStart).toBeGreaterThanOrEqual(0);
    expect(html.indexOf('<script', scriptStart + '<script'.length)).toBe(-1);
    const scriptOpenEnd = html.indexOf('>', scriptStart);
    expect(scriptOpenEnd).toBeGreaterThan(scriptStart);
    const scriptTag = html.slice(scriptStart, scriptOpenEnd + 1);
    expect(scriptTag).toMatch(/\btype="module"/);
    expect(
      html
        .slice(scriptOpenEnd + 1)
        .trimStart()
        .startsWith('</script>'),
    ).toBe(true);
    const entryUrl = /\bsrc="([^"]+)"/.exec(scriptTag)?.[1];
    expect(entryUrl).toMatch(/^\/assets\/index-[A-Za-z0-9_-]+\.js$/);

    const entry = await readFile(join(dist, entryUrl!.slice(1)), 'utf8');
    // The compiler plugin handled counter.tsx and emitted the generated custom
    // element (the source marker comes from the compiled artifact, not the
    // authored file).
    expect(entry).toContain('counter.tsx#Counter');
    expect(entry).toMatch(/customElements\.define\([`'"]proof-counter[`'"]/);
    // The Element shell runtime is bundled, and the click handler and reactive
    // count expression survived compilation and minification.
    expect(entry).toContain('attachShadow');
    expect(entry).toMatch(/addEventListener\([`'"]click[`'"]/);
    expect(entry).toMatch(/Count: \$\{[^}]+\}/);
    // Element and Compiler output is bundled: the published copy of the
    // example installs those packages, and an unresolved import would break
    // the browser at runtime even though the build itself succeeded.
    expect(entry).not.toMatch(/(?:from\s*|import\s*\(?\s*)[`'"]@openelement\//);
    expect(entry).not.toContain('react/jsx');
  } finally {
    await cleanup();
  }
}, 20_000);
