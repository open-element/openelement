import { nativeScopedDsd } from '../../../tools/lib/scoped-dsd-probe.ts';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { readIslandConfig } from '../src/vite/internal/ssg/island-sidecar-config.ts';
import { createBuildFixture, runBuild, write } from './composition-build-testlib.ts';

const fixture = createBuildFixture('scoped-owners');
let dist: string;

test('local definitions require static value imports and an open shadow owner', () => {
  const read = (map: string, root = 'shadow') =>
    readIslandConfig(`
    import Card, { type Other } from './card';
    export const openElement = defineIslandConfig({root:'${root}',scopedElements:{${map}}});
  `);
  const entry = "'x-card': Card";
  expect(read(entry)?.scopedElements).toEqual({
    'x-card': { exportName: 'default', modulePath: './card' },
  });
  for (const bad of ['', "'x-card': Other", "'x-card': get()", 'div: Card', entry + ',' + entry])
    expect(() => read(bad)).toThrow(/scopedElements/);
  for (const root of ['light', 'closed']) expect(() => read(entry, root)).toThrow(/scopedElements/);
});

beforeAll(async () => {
  const root = await fixture.createApp('oe-local-owners-');
  dist = join(root, 'dist');
  const file = (path: string, body: string) => write(join(root, 'app', path), body);
  for (const name of ['left', 'right']) {
    await file(
      name + '.ts',
      `export class Card extends HTMLElement {
      connectedCallback(){this.dataset.owner='${name}';this.onclick=()=>this.dataset.clicked='${name}'}
    }`,
    );
    await file(
      'islands/owner-' + name + '.tsx',
      `
      import { defineIslandConfig } from '@openelement/router';
      import { Card as Local } from '../${name}.ts';
      export const openElement = defineIslandConfig({root:'shadow',hydrate:'load',ssr:true,scopedElements:{'x-card':Local}});
      export default function Panel(){return <div><input/><x-card>${name}</x-card></div>}`,
    );
  }
  await file(
    'islands/x-card.tsx',
    `
    import { defineIslandConfig } from '@openelement/router';
    export const openElement=defineIslandConfig({root:'shadow',hydrate:'load',ssr:true});
    export default function Card(){return <p>Global</p>}`,
  );
  await file(
    'components/example.tsx',
    `
    import { defineIslandConfig } from '@openelement/router';
    export const openElement=defineIslandConfig({root:'shadow',tag:'example-page'});
    export default function Example(){return <main><owner-left/><owner-right/><x-card/></main>}`,
  );
  await file(
    'routes/index.tsx',
    `
    import { definePage } from '@openelement/router';
    import Example from '../components/example.tsx';
    export default definePage(Example,{renderIntent:{mode:'static'}});`,
  );
  const { code, output } = await runBuild(root);
  expect(code, output).toBe(0);
  const html = await readFile(join(dist, 'index.html'), 'utf8');
  expect(html.match(/shadowrootcustomelementregistry/g)).toHaveLength(2);
  expect(html.match(/<p>Global<\/p>/g)).toHaveLength(1);
  expect(html).toContain('<x-card>left</x-card>');
}, 60_000);
afterAll(fixture.cleanup);

for (const engine of [chromium, firefox, webkit]) {
  test(
    engine.name() + ' preserves owner-local DSD and leaves unsupported trees readable',
    async () => {
      const browser = await engine.launch();
      try {
        const context = await browser.newContext({ javaScriptEnabled: false });
        const fallback = await context.newPage();
        const page = await browser.newPage();
        const errors: string[] = [];
        const warnings: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => {
          if (m.type() === 'warning') warnings.push(m.text());
        });
        for (const tab of [fallback, page])
          await tab.route('https://fixture.test/**', (route) => {
            const path = new URL(route.request().url()).pathname;
            return route.fulfill({ path: join(dist, path === '/' ? 'index.html' : path) });
          });
        await fallback.goto('https://fixture.test/');
        for (const name of ['left', 'right']) {
          const leaf = fallback.locator('owner-' + name + ' x-card');
          expect(await leaf.isVisible()).toBe(true);
          expect(await leaf.textContent()).toBe(name);
        }
        await context.close();
        await page.goto('https://fixture.test/');
        const scoped = await nativeScopedDsd(page);
        if (!scoped)
          await expect
            .poll(() => warnings.join(' '))
            .toContain('Scoped custom elements unavailable');
        else
          await page.waitForFunction(
            () => ['x-card', 'owner-left', 'owner-right'].every((tag) => customElements.get(tag)),
            undefined,
            { timeout: 3000 },
          );
        const result = await page.evaluate(() => {
          const main = document.querySelector('example-page')!.shadowRoot!;
          return ['owner-left', 'owner-right'].map((tag) => {
            const host = main.querySelector(tag)!;
            const root = host.shadowRoot!;
            const child = root.querySelector('x-card')!;
            const input = root.querySelector('input')!;
            input.value = 'typed';
            host.remove();
            main.append(host);
            (child as HTMLElement).click();
            const fresh = document.createElement(tag);
            main.append(fresh);
            return [
              fresh.shadowRoot?.querySelector('x-card')?.getAttribute('data-owner') ?? null,
              root.customElementRegistry?.get('x-card') === child.constructor,
              child.textContent,
              child.getAttribute('data-owner'),
              child.getAttribute('data-clicked'),
              root.querySelector('input') === input,
              input.value,
              root.querySelector('x-card') === child,
              !!customElements.get('x-card'),
            ];
          });
        });
        expect(errors).toEqual([]);
        expect(result).toEqual(
          ['left', 'right'].map((name) => [
            scoped ? name : null,
            scoped,
            name,
            scoped ? name : null,
            scoped ? name : null,
            true,
            'typed',
            true,
            scoped,
          ]),
        );
      } finally {
        await browser.close();
      }
    },
  );
}

test('dev owner activation keeps sibling definitions independent after a constructor edit', async () => {
  const { createServer } = await import('vite');
  const root = join(dist, '..');
  const server = await createServer({
    root,
    configLoader: 'native',
    logLevel: 'silent',
    server: { host: '127.0.0.1', port: 0 },
  });
  const browser = await chromium.launch();
  try {
    await server.listen();
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const response = await page.goto(server.resolvedUrls!.local[0]!);
    expect(response?.status(), await response?.text()).toBe(200);
    const names = () =>
      page
        .locator('owner-left x-card,owner-right x-card')
        .evaluateAll((list) => list.map((el) => el.getAttribute('data-owner')));
    await expect.poll(names, { timeout: 6500 }).toEqual(['left', 'right']);
    await write(
      join(root, 'app', 'left.ts'),
      "export class Card extends HTMLElement { connectedCallback(){this.dataset.owner='updated'} }",
    );
    await expect.poll(names, { timeout: 10000 }).toEqual(['updated', 'right']);
    expect(errors).toEqual([]);
  } finally {
    await server.close();
    await browser.close();
  }
}, 30000);
