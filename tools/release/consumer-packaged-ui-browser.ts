import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';

/** Serve ordinary ESM from the isolated install, without an OE plugin or bundler. */
export async function proveUiBrowser(tmp: string): Promise<void> {
  const modules = join(tmp, 'node_modules');
  const imports: Record<string, string> = {};
  for (const name of [
    '@openelement/ui',
    '@openelement/element',
    '@openelement/protocol',
    '@preact/signals-core',
  ]) {
    const manifest = JSON.parse(readFileSync(join(modules, name, 'package.json'), 'utf8'));
    for (const [key, target] of Object.entries<{ browser?: string; import?: string }>(
      manifest.exports,
    )) {
      const file = target.browser ?? target.import;
      if (file) imports[name + key.slice(1)] = '/' + name + file.slice(1);
    }
  }
  const sample = '<open-code-block><pre><code>one &lt; two</code></pre></open-code-block>';
  const scope =
    '<div><template shadowrootmode="open" shadowrootcustomelementregistry>' +
    sample +
    '</template></div>';
  const html = `<!doctype html><script type="importmap">${JSON.stringify({ imports })}</script>
    <main>${sample}<open-button>Run</open-button></main>${scope}${scope}`;
  const origin = 'https://packed-ui.test/';
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      for (const javaScriptEnabled of [false, true]) {
        const page = await browser.newPage({ javaScriptEnabled });
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await page.route('**/*', (route) => {
          const url = route.request().url();
          if (url === origin) return route.fulfill({ contentType: 'text/html', body: html });
          if (!url.startsWith(origin) || !url.endsWith('.js')) return route.abort();
          return route.fulfill({
            path: join(modules, new URL(url).pathname),
            contentType: 'text/javascript',
          });
        });
        await page.goto(origin);
        const code = page.locator('main code');
        assert(await code.isVisible());
        await code.selectText();
        assert.equal(await page.evaluate(() => getSelection()?.toString()), 'one < two');
        if (!javaScriptEnabled) {
          await page.close();
          continue;
        }
        const scoped = await page.evaluate(async () => {
          const tag = 'open-code-block';
          const block = document.querySelector(tag)!;
          const code = block.querySelector('code');
          const roots = Array.from(
            document.querySelectorAll('body > div'),
            (div) => div.shadowRoot!,
          );
          const children = roots.map((root) => root.firstElementChild!);
          const load = (name: string) => import('@openelement/ui/' + name);
          const { OpenCodeBlockElement } = await load(tag);
          const { OpenButtonElement } = await load('open-button');
          if (customElements.get(tag) || customElements.get('open-button'))
            throw Error('import registered globally');
          Object.assign(block, { copyLabel: 'Copy sample' });
          customElements.define('open-button', OpenButtonElement);
          if (!(document.querySelector('open-button') instanceof OpenButtonElement))
            throw Error('button upgrade failed');
          if (roots.every((root) => root.customElementRegistry === null)) {
            customElements.define(tag, OpenCodeBlockElement);
            for (const [index, root] of roots.entries()) {
              const registry = new CustomElementRegistry();
              class Local extends OpenCodeBlockElement {}
              if (index === 0) registry.define(tag, Local);
              registry.initialize(root);
              if (index === 1) {
                // WebKit 26.4 does not revisit an initialized DSD tree on late definition.
                registry.define(tag, Local);
                registry.upgrade(root);
              }
              const child = children[index];
              if (
                child !== root.firstElementChild ||
                !(child instanceof Local) ||
                child.shadowRoot?.customElementRegistry !== registry ||
                document.createElement(tag, { customElementRegistry: registry }).constructor !==
                  Local
              )
                throw Error('scoped identity lost in root ' + index);
              try {
                registry.define(tag, OpenCodeBlockElement);
                throw Error('conflicting definition accepted');
              } catch (error) {
                if (!(error instanceof DOMException && error.name === 'NotSupportedError'))
                  throw error;
              }
              Object.assign(child, { copyLabel: 'Scope ' + index });
            }
          } else {
            // Without deferred upgrade never register a competing tag globally.
            if (!children.every((child) => child.textContent === 'one < two' && !child.shadowRoot))
              throw Error('lost scoped fallback');
            roots.forEach((root) => root.host.remove());
            customElements.define(tag, OpenCodeBlockElement);
          }
          if (
            block.constructor !== OpenCodeBlockElement ||
            block.querySelector('code') !== code ||
            block.hasAttribute('copyLabel')
          )
            throw Error('global upgrade changed the sample');
          const writes: string[] = [];
          Object.defineProperty(navigator, 'clipboard', {
            value: {
              writes,
              writeText(text: string) {
                writes.push(text);
                if (writes.length > 1) return Promise.reject(Error('denied'));
                return Promise.resolve();
              },
            },
          });
          return children[0].isConnected;
        });
        if (engine !== firefox) assert(scoped, engine.name() + ' lost native scoped DSD');
        const copy = page.locator('main [part=copy]');
        if (scoped) {
          assert.deepEqual(await page.locator('body > div [part=copy]').allTextContents(), [
            'Scope 0',
            'Scope 1',
          ]);
        }
        await copy.filter({ hasText: 'Copy sample' }).press('Enter');
        await copy.filter({ hasText: 'Copied!' }).waitFor();
        await page
          .locator('main open-code-block')
          .evaluate((host) => host.parentElement!.append(host));
        await copy.press('Space');
        await copy.filter({ hasText: 'Failed' }).waitFor();
        assert.deepEqual(await page.evaluate(() => Reflect.get(navigator.clipboard, 'writes')), [
          'one < two',
          'one < two',
        ]);
        assert.equal(await code.textContent(), 'one < two');
        assert.deepEqual(errors, []);
        console.log(
          `PASS packed UI ${engine.name()} ${browser.version()} — ${scoped ? 'scoped DSD' : 'readable fallback'}`,
        );
      }
    } finally {
      await browser.close();
    }
  }
}
