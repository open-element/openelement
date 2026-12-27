/**
 * Gate for examples/quote: the HTML-first progressive enhancement acceptance
 * application (script-free `/` read-only quote plus request-time `/edit` with
 * native form action and `<quote-editor>` shadow island).
 *
 * Copies the example into a scratch project outside the workspace, links the
 * workspace framework packages and Vite the way an installed consumer resolves
 * them, runs `buildApp` against the example's own `vite.config.js`, and
 * exercises both the emitted static snapshot (`dist-public/`) and the built
 * request-time server entry (`dist/server/index.js`). Browser click and
 * claim checks against packed candidate tarballs remain a manual walkthrough.
 */
import { readFile, mkdir, mkdtemp, cp, realpath, rm, symlink } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from 'vitest';
import { buildApp } from '../src/vite/index.ts';

const REPO_ROOT = join(import.meta.dirname, '../../..');
const EXAMPLE = join(REPO_ROOT, 'examples/quote');
const require = createRequire(import.meta.url);

async function prepareQuoteExample(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(await realpath(tmpdir()), 'oe-quote-example-'));
  const root = join(dir, 'app');
  try {
    await cp(EXAMPLE, root, { recursive: true });
    await mkdir(join(root, 'node_modules/@openelement'), { recursive: true });
    for (const pkg of ['protocol', 'element', 'compiler', 'router'] as const) {
      await symlink(
        await realpath(join(REPO_ROOT, 'packages', pkg)),
        join(root, 'node_modules/@openelement', pkg),
        'dir',
      );
    }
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

test('the quote example builds a script-free static index and a working request-time form action', async () => {
  const { root, cleanup } = await prepareQuoteExample();
  try {
    await buildApp({ root, logLevel: 'silent' });

    // `/` is prerendered as complete HTML with zero client scripts.
    const indexHtml = await readFile(join(root, 'dist-public/index.html'), 'utf8');
    expect(indexHtml).toContain('Read-only quote');
    expect(indexHtml).toContain('Notebook');
    expect(indexHtml).toContain('Total: 25');
    expect(indexHtml).not.toContain('<script');

    // Load the built WinterCG server entry and exercise both GET and no-JS POST.
    const serverUrl = pathToFileURL(join(root, 'dist/server/index.js')).href;
    const mod = (await import(serverUrl)) as {
      default: (request: Request) => Promise<Response>;
    };
    expect(typeof mod.default).toBe('function');

    const editGet = await mod.default(new Request('http://quote.test/edit'));
    expect(editGet.status).toBe(200);
    const editHtml = await editGet.text();
    expect(editHtml).toContain('Editable quote');
    expect(editHtml).toContain('Server price: 25; initial total: 25');
    expect(editHtml).toContain('<quote-editor');
    expect(editHtml).toContain('<template shadowrootmode="open"');
    expect(editHtml).toContain('method="post"');
    expect(editHtml).toContain('action="/edit"');

    // Valid native form POST redirects with the server-calculated total (303 PRG).
    const validForm = new FormData();
    validForm.set('quantity', '3');
    const validPost = await mod.default(
      new Request('http://quote.test/edit', {
        method: 'POST',
        headers: { origin: 'http://quote.test' },
        body: validForm,
      }),
    );
    expect(validPost.status).toBe(303);
    expect(validPost.headers.get('location')).toBe('/edit?total=75');

    // Out-of-range native form POST fails closed via redirect to the error state.
    const invalidForm = new FormData();
    invalidForm.set('quantity', '9');
    const invalidPost = await mod.default(
      new Request('http://quote.test/edit', {
        method: 'POST',
        headers: { origin: 'http://quote.test' },
        body: invalidForm,
      }),
    );
    expect(invalidPost.status).toBe(303);
    expect(invalidPost.headers.get('location')).toBe('/edit?error=invalid');
  } finally {
    await cleanup();
  }
}, 45_000);
