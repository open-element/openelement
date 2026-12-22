import assert from 'node:assert/strict';
import type { OpenElementPackageManifest } from '../../packages/protocol/src/manifest.ts';
import type { CustomElementsManifest } from '../../packages/ui/tools/generate-cem.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { cssExportSubpaths } from './check-package-artifacts-scans.ts';
import { verifyManual } from './pack-surface-scan.ts';
import { formatJson } from '@openelement/element/build-utils';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { walkPackedDeclarations } from './consumer-packaged-graphs.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  runProcess,
  CONSUMER_NPM_FLAGS,
  runConsumerOrThrow,
} from './consumer-packaged-process.ts';
import { tmpdir } from 'node:os';
import { packedFileSpecs, resolvePackedAppTarballs } from './consumer-packaged-tarballs.ts';
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { nativeScopedDsd } from '../lib/scoped-dsd-probe.ts';

const origin = 'https://packed-ui.test/';

// Execute only the trusted example below. Dependency records are inputs to comparison.
function codeBlockExample(modules: string) {
  const entry = '@openelement/ui/open-code-block';
  const register = `import { OpenCodeBlockElement } from '@openelement/ui/open-code-block';
customElements.define('open-code-block', OpenCodeBlockElement);`;
  const label = `${register}
const block = document.querySelector('open-code-block');
block.copyLabel = 'Copy sample';`;
  for (const [pkg, example] of [
    ['element', register],
    ['ui', label],
  ] as const) {
    const read = (file: string) => readFileSync(join(modules, '@openelement', pkg, file), 'utf8');
    verifyManual(read);
    const index = JSON.parse(read('agent-docs.json'));
    const task = index.tasks.find(
      (item: { entry?: string; dependency?: string }) => (item.entry ?? item.dependency) === entry,
    );
    assert.equal(task.environment, 'Browser');
    const record = JSON.parse(read(task.file)).find(
      (item: { anchor: string }) => item.anchor === task.anchor,
    );
    assert.equal(
      /```js\n([\s\S]*?)\n```/.exec(record.markdown)?.[1],
      example,
      pkg + ' installed example',
    );
  }
  return label;
}

/** Check the installed guides and their declared DOM surface in a clean browser realm. */
async function checkUiContract(page: Page, cem: CustomElementsManifest) {
  const declarations = cem.modules.flatMap((m) => m.declarations);
  await page.locator('[part=copy]').filter({ hasText: 'Copy sample' }).waitFor();
  await page.locator('open-code-block').evaluate((el) => el.setAttribute('copyLabel', 'ignored'));
  assert.equal(await page.locator('[part=copy]').innerText(), 'Copy sample');
  const actual = await page.evaluate(async (entries) => {
    const facts = [];
    for (const { name, tagName, events = [] } of entries) {
      const ctor = (await import('@openelement/ui/' + tagName))[name];
      if (tagName !== 'open-code-block') customElements.define(tagName, ctor);
      const host = document.querySelector<HTMLElement>(tagName) ?? document.createElement(tagName);
      if (tagName === 'open-theme-toggle') {
        const wrapper = document.createElement('div');
        document.body.append(wrapper);
        wrapper.attachShadow({ mode: 'open' }).append(host);
      } else if (!host.isConnected) document.body.append(host);
      if (host.constructor !== ctor || !host.shadowRoot) throw Error('Missing upgrade: ' + tagName);
      const root = host.shadowRoot;
      const slots = Array.from(root.querySelectorAll('slot'), (s) => s.name).sort();
      const parts = Array.from(root.querySelectorAll('[part]'))
        .flatMap((el) => Array.from(el.part))
        .sort();
      const seen: string[] = [];
      await new Promise(requestAnimationFrame);
      for (const event of events)
        host.addEventListener(event.name, (e) => {
          if (e instanceof CustomEvent && e.target === host) seen.push(e.type);
        });
      const themes: string[] = [];
      if (tagName === 'open-theme-toggle')
        window.addEventListener('open:theme-change', (e) =>
          themes.push((e as CustomEvent).detail.theme),
        );
      if (tagName === 'open-input') {
        const input = root.querySelector('input')!;
        input.focus();
        input.value = 'sample';
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new Event('change'));
        input.blur();
      } else if (tagName === 'open-dialog') {
        host.setAttribute('open', '');
        root.querySelector<HTMLElement>('[part=close]')!.click();
      } else if (tagName === 'open-button' || tagName === 'open-theme-toggle') {
        root.querySelector('button')!.click();
      }
      await new Promise(requestAnimationFrame);
      if (
        tagName === 'open-theme-toggle' &&
        (themes.length !== 1 || themes[0] !== host.getAttribute('theme'))
      )
        throw Error('Window theme events: ' + JSON.stringify(themes));
      facts.push({ tagName, slots, parts, events: seen.sort() });
    }
    return facts;
  }, declarations);
  const names = (items: { name: string }[] = []) => items.map((item) => item.name).sort();
  assert.deepEqual(
    actual,
    declarations.map((d) => ({
      tagName: d.tagName,
      slots: names(d.slots),
      parts: names(d.cssParts),
      events: names(d.events),
    })),
  );
}

async function serve(page: Page, root: string, html: string) {
  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (url === origin) return route.fulfill({ contentType: 'text/html', body: html });
    const css = url.startsWith(origin + '@openelement/ui/') && url.endsWith('.css');
    if (!url.startsWith(origin) || (!css && !url.endsWith('.js'))) return route.abort();
    return route.fulfill({
      path: join(root, new URL(url).pathname),
      contentType: css ? 'text/css' : 'text/javascript',
    });
  });
  await page.goto(origin);
}

async function proveCopy(page: Page, react: boolean) {
  await page.evaluate(() => {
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
  });
  const copy = page.locator('main [part=copy]');
  await copy.filter({ hasText: 'Copy sample' }).press('Enter');
  await copy.filter({ hasText: 'Copied!' }).waitFor();
  if (react) {
    await page.locator('main open-code-block').evaluate(async (host) => {
      const parent = host.parentElement!;
      let removed = false;
      const observer = new MutationObserver((records) => {
        removed ||= records.some((record) => [...record.removedNodes].includes(host));
      });
      observer.observe(parent, { childList: true });
      parent.querySelector('button')!.click();
      await new Promise(requestAnimationFrame);
      observer.disconnect();
      if (!removed || parent.lastElementChild !== host)
        throw Error('React replaced or did not reconnect the code block');
    });
  } else {
    await page.locator('main open-code-block').evaluate((host) => host.parentElement!.append(host));
  }
  await copy.press('Space');
  await copy.filter({ hasText: 'Failed' }).waitFor();
  assert.deepEqual(await page.evaluate(() => Reflect.get(navigator.clipboard, 'writes')), [
    'one < two',
    'one < two',
  ]);
  assert.equal(await page.locator('main code').textContent(), 'one < two');
}

/** Serve ordinary ESM from the isolated install, without an OE plugin or bundler. */
async function proveUiBrowser(
  tmp: string,
  cem: CustomElementsManifest,
  draftFields: string,
): Promise<void> {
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
  const example = codeBlockExample(modules);
  const scope =
    '<div><template shadowrootmode="open" shadowrootcustomelementregistry>' +
    sample +
    '</template></div>';
  const html = `<!doctype html><script type="importmap">${JSON.stringify({ imports })}</script>
    <main>${sample}<open-button>Run</open-button></main>${scope}${scope}
    <form id="drafts">${draftFields}</form>`;
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      const guide = await browser.newPage();
      guide.setDefaultTimeout(5000);
      const failures: string[] = [];
      guide.on('pageerror', (e) => failures.push(e.message));
      await serve(
        guide,
        modules,
        `<!doctype html><script type="importmap">${JSON.stringify({ imports })}</script><main>${sample}</main><script type="module">${example}</script>`,
      );
      await checkUiContract(guide, cem);
      await proveCopy(guide, false);
      assert.deepEqual(failures, []);
      await guide.close();
      console.log('PASS installed UI and Element guides and CEM', engine.name());
      for (const javaScriptEnabled of [false, true]) {
        const page = await browser.newPage({ javaScriptEnabled });
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        await serve(page, modules, html);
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
          return children[0].isConnected;
        });
        assert.equal(scoped, await nativeScopedDsd(page), engine.name() + ' scoped DSD');
        if (scoped) {
          assert.deepEqual(await page.locator('body > div [part=copy]').allTextContents(), [
            'Scope 0',
            'Scope 1',
          ]);
        }
        const drafts = page.locator('#drafts');
        const draft = drafts.getByRole('textbox', { name: 'draft' });
        assert.equal(await draft.inputValue(), 'abc');
        await drafts.getByRole('textbox', { name: 'cleared' }).fill('');
        await drafts.getByRole('textbox', { name: 'override' }).fill('typed');
        await drafts.locator('open-input[name=override]').evaluate((node) => {
          Reflect.set(node, 'value', 'app');
          Reflect.set(node, 'name', 'renamed');
        });
        await draft.fill('draft text');
        const original = await draft.elementHandle();
        await draft.evaluate((node) => (node as HTMLInputElement).setSelectionRange(2, 5));
        await page.evaluate(async () => {
          const { OpenInputElement } = await import('@openelement/ui/' + 'open-input');
          const form = document.createElement('form');
          form.innerHTML =
            '<fieldset><legend><open-input name="legend"></open-input></legend><open-input name="x" value="abc"></open-input><open-button type="button">Inside</open-button></fieldset><open-button type="submit">Submit</open-button><open-button type="reset">Reset</open-button>';
          for (const type of ['submit', 'reset']) {
            form.addEventListener(type, (event) => {
              if (type === 'submit') event.preventDefault();
              form.dataset.actions = (form.dataset.actions ?? '') + type;
            });
          }
          document.body.append(form);
          customElements.define('open-input', OpenInputElement);
        });
        assert(original);
        assert.deepEqual(
          await original.evaluate((node) => {
            const input = node as HTMLInputElement;
            return [
              input.isConnected,
              input.matches(':focus'),
              input.value,
              input.selectionStart,
              input.selectionEnd,
            ];
          }),
          [true, true, 'draft text', 2, 5],
        );
        assert.deepEqual(
          await drafts.evaluate((node) => {
            const owner = node as HTMLFormElement;
            return [
              Array.from(owner.querySelectorAll('open-input'), (host) =>
                Reflect.get(host, 'value'),
              ),
              Object.fromEntries(new FormData(owner)),
              owner.checkValidity(),
            ];
          }),
          [['draft text', 'app', ''], { draft: 'draft text', renamed: 'app', cleared: '' }, false],
        );
        assert.equal(await drafts.getByRole('textbox', { name: 'override' }).inputValue(), 'app');
        await drafts.evaluate((node) => node.remove());
        const form = page.locator('form');
        const control = form.locator('open-input[name=x] input');
        const submitted = () =>
          form.evaluate((node) => new FormData(node as HTMLFormElement).get('x'));
        assert.equal(await control.inputValue(), 'abc');
        assert.equal(await submitted(), 'abc');
        // FormData reads the custom element's name, not the inner input's.
        assert.deepEqual(
          await form.evaluate((node) => {
            const owner = node as HTMLFormElement;
            const field = owner.querySelector('open-input[name=x]')!;
            const added = document.createElement('open-input');
            Reflect.set(added, 'name', 'new');
            Reflect.set(added, 'value', 'second');
            owner.append(added);
            Reflect.set(field, 'name', 'new');
            const both = new FormData(owner);
            Reflect.set(field, 'name', '');
            const remaining = new FormData(owner);
            field.setAttribute('name', 'x');
            added.remove();
            return [both.has('x'), both.getAll('new'), remaining.getAll('new'), remaining.has('')];
          }),
          [false, ['abc', 'second'], ['second'], false],
        );
        assert.equal(await submitted(), 'abc');
        await control.fill('edited');
        await form.evaluate((node) => document.body.append(node));
        assert.equal(await control.inputValue(), 'edited');
        assert.equal(await submitted(), 'edited');
        const fieldset = form.locator('fieldset');
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', true));
        assert.equal(await submitted(), null);
        assert.equal(await control.isDisabled(), true);
        const legend = form.locator('legend input');
        assert.equal(await legend.isEnabled(), true);
        await legend.focus();
        await control.focus();
        assert.equal(await control.evaluate((node) => node.matches(':focus')), false);
        await page.keyboard.press('Tab');
        assert.equal(await control.evaluate((node) => node.matches(':focus')), false);
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', false));
        assert.equal(await control.isEnabled(), true);
        assert.equal(await submitted(), 'edited');
        // An authored disabled property must take the same native form path
        // as the attribute. An ancestor fieldset must never overwrite it.
        const host = form.locator('open-input[name=x]');
        const valid = () => form.evaluate((node) => (node as HTMLFormElement).checkValidity());
        await host.evaluate((node) => Reflect.set(node, 'disabled', true));
        assert.equal(await submitted(), null);
        assert.equal(await host.evaluate((node) => node.matches(':disabled')), true);
        await host.evaluate((node) => {
          Reflect.set(node, 'required', true);
          Reflect.set(node, 'value', '');
        });
        assert.equal(await valid(), true);
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', true));
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', false));
        assert.equal(await control.isDisabled(), true);
        assert.equal(await submitted(), null);
        await host.evaluate((node) => Reflect.set(node, 'disabled', false));
        assert.equal(await valid(), false);
        assert.equal(await submitted(), '');
        await host.evaluate((node) => node.setAttribute('disabled', ''));
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', true));
        await host.evaluate((node) => Reflect.set(node, 'disabled', false));
        assert.equal(await host.getAttribute('disabled'), null);
        assert.equal(await control.isDisabled(), true);
        const inside = fieldset.getByRole('button', { name: 'Inside' });
        assert.equal(await inside.isDisabled(), true);
        await inside.focus();
        assert.equal(await inside.evaluate((node) => node.matches(':focus')), false);
        const action = fieldset.locator('open-button');
        const link = action.locator('a');
        for (const href of ['#first', '#second']) {
          await action.evaluate((node, target) => node.setAttribute('href', target), href);
          assert.equal(await link.getAttribute('href'), null);
          assert.equal(await link.getAttribute('aria-disabled'), 'true');
          await link.focus();
          assert.equal(await link.evaluate((node) => node.matches(':focus')), false);
        }
        await action.evaluate((node) => {
          const parent = node.parentElement!;
          node.remove();
          parent.append(node);
        });
        assert.equal(await link.getAttribute('href'), null);
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', false));
        assert.equal(await link.getAttribute('href'), '#second');
        assert.equal(await link.getAttribute('aria-disabled'), null);
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', true));
        await action.evaluate((node) => node.removeAttribute('href'));
        assert.equal(await inside.isDisabled(), true);
        await fieldset.evaluate((node) => node.toggleAttribute('disabled', false));
        assert.equal(await inside.isEnabled(), true);
        assert.equal(await control.isEnabled(), true);
        await control.fill('edited');
        assert.equal(await valid(), true);
        assert.equal(await submitted(), 'edited');
        let actions = '';
        for (const type of ['submit', 'reset']) {
          const button = form.locator('open-button[type=' + type + '] button');
          await form.evaluate((node) =>
            node.addEventListener('click', (event) => event.preventDefault(), {
              capture: true,
              once: true,
            }),
          );
          await button.click();
          assert.equal(await form.getAttribute('data-actions'), actions || null);
          await button.evaluate((node) => {
            const host = (node.getRootNode() as ShadowRoot).host;
            host.addEventListener('open-click', () => host.setAttribute('disabled', ''), {
              once: true,
            });
          });
          await button.click();
          assert.equal(await form.getAttribute('data-actions'), actions || null);
          await button.evaluate((node) =>
            (node.getRootNode() as ShadowRoot).host.removeAttribute('disabled'),
          );
          await button.press(type === 'submit' ? 'Enter' : 'Space');
          actions += type;
          assert.equal(await form.getAttribute('data-actions'), actions);
        }
        assert.equal(await control.inputValue(), '');
        // Native named access can hide form methods and DOM properties.
        await form.evaluate((node) => {
          node.id = 'external';
          for (const button of node.querySelectorAll(
            'open-button[type=submit], open-button[type=reset]',
          )) {
            button.setAttribute('form', node.id);
            document.body.append(button);
          }
          for (const name of ['tagName', 'ownerDocument', 'requestSubmit', 'reset']) {
            const input = document.createElement('input');
            input.name = name;
            node.append(input);
          }
        });
        await page.locator('body > open-button[type=submit] button').click();
        assert.equal(await form.getAttribute('data-actions'), actions);
        await control.fill('valid again');
        assert.equal(await valid(), true);
        for (const type of ['submit', 'reset']) {
          await page.locator('body > open-button[type=' + type + '] button').click();
          actions += type;
          assert.equal(await form.getAttribute('data-actions'), actions);
        }
        assert.equal(await control.inputValue(), '');
        await proveCopy(page, false);
        assert.deepEqual(errors, []);
        console.log(
          `PASS packed UI ${engine.name()} ${browser.version()} — ${scoped ? 'scoped DSD' : 'readable fallback'}`,
        );
      }
    } finally {
      await browser.close();
    }
  }
  await proveReact(tmp);
}

async function proveReact(tmp: string) {
  const react = '19.3.1';
  await runConsumerOrThrow(
    'npm',
    [
      'install',
      '--no-save',
      ...CONSUMER_NPM_FLAGS,
      `vite@${ROOT_DEV_PINS.vite}`,
      `react@${react}`,
      `react-dom@${react}`,
    ],
    tmp,
  );
  writeFileSync(
    join(tmp, 'index.html'),
    '<!doctype html><main></main><script type="module" src="/main.jsx"></script>',
  );
  writeFileSync(
    join(tmp, 'main.jsx'),
    `import React, {useState} from 'react';
import { createRoot } from 'react-dom/client';
import { OpenCodeBlockElement } from '@openelement/ui/open-code-block';
if (customElements.get('open-code-block')) throw Error('React import registered globally');
customElements.define('open-code-block', OpenCodeBlockElement);
function App() {
  const [moved, setMoved] = useState(false);
  const code = <open-code-block key="code" copyLabel="Copy sample"><pre><code>one &lt; two</code></pre></open-code-block>;
  const move = <button key="move" onClick={() => setMoved(true)}>Move</button>;
  return moved ? [move, code] : [code, move];
}
createRoot(document.querySelector('main')).render(<App />);
`,
  );
  await runConsumerOrThrow(
    'node',
    [
      '--input-type=module',
      '-e',
      `
import { build } from 'vite';
import assert from 'node:assert/strict';
const result = await build({configFile:false});
const ids = [result].flat().flatMap(r => r.output.flatMap(c => c.moduleIds ?? []));
const ui = ids.filter(id => id.includes('@openelement/ui/src/open-'));
assert(ui.some(id => id.endsWith('open-code-block.generated.js')));
assert.deepEqual(ui.filter(id => !id.includes('/open-code-block.')), []);
assert(!ids.some(id => id.includes('@openelement/router/') || id.includes('@openelement/compiler/')));
`,
    ],
    tmp,
  );
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const dist = join(tmp, 'dist');
    await serve(page, dist, readFileSync(join(dist, 'index.html'), 'utf8'));
    await proveCopy(page, true);
    assert.deepEqual(errors, []);
    console.log(`PASS packed UI React ${react} + Vite ${ROOT_DEV_PINS.vite} production`);
  } finally {
    await browser.close();
  }
}

/** Packed UI consumer: fresh TypeScript project installs the UI tarball and typechecks. */

const INSTALL_TIMEOUT_MS = 5 * 60_000;
const TYPES_TIMEOUT_MS = 5 * 60_000;

const tarballs = await resolvePackedAppTarballs([
  '@openelement/ui',
  '@openelement/element',
  '@openelement/protocol',
]);
const tmp = await mkdtemp(join(tmpdir(), 'openelement-packaged-ui-'));
try {
  writeFileSync(
    join(tmp, 'package.json'),
    formatJson({
      name: 'openelement-packed-ui-consumer',
      private: true,
      type: 'module',
      dependencies: {
        ...packedFileSpecs(tarballs),
        typescript: ROOT_DEV_PINS.typescript,
      },
    }),
  );
  const install = await runProcess('npm', ['install', ...CONSUMER_NPM_FLAGS], tmp, {
    env: { NPM_CONFIG_CACHE: join(tmp, '.npm-cache') },
    timeoutMs: INSTALL_TIMEOUT_MS,
  });
  if (!install.success) throw new Error(`Packed UI installation failed:\n${install.output}`);
  console.log(
    'PASS packaged-ui install — UI + element tarballs installed under an empty npm cache',
  );

  await assertConsumerDoesNotResolveIntoRepository(
    join(tmp, 'node_modules'),
    'Packed UI consumer',
    {
      requiredPackages: ['@openelement/ui', '@openelement/element'],
    },
  );
  console.log('PASS packaged-ui boundary — no dependency resolves into the repository');

  const uiDir = join(tmp, 'node_modules', '@openelement', 'ui');
  const pkgJson = JSON.parse(readFileSync(join(uiDir, 'package.json'), 'utf8'));
  const cem = JSON.parse(readFileSync(join(uiDir, pkgJson.customElements), 'utf8'));
  const { manifest }: { manifest: OpenElementPackageManifest } = await import(
    pathToFileURL(join(uiDir, pkgJson.exports['./manifest'].import)).href
  );
  let drafts = '';
  for (const { path, declarations } of cem.modules) {
    for (const { tagName, name, attributes = [], members } of declarations) {
      assert.equal('./' + path, pkgJson.exports['./' + tagName]?.import, tagName + ' CEM path');
      const entry = await import(pathToFileURL(join(uiDir, path)).href);
      const delivery = manifest.declarations.find((d) => d.tagName === tagName)?.openElement;
      assert.equal(delivery?.module, '@openelement/ui/' + tagName);
      assert.equal(delivery?.export, name);
      assert(delivery?.ssrHostExport, tagName + ' missing SSR metadata');
      const render = entry[delivery.ssrHostExport];
      assert.equal(typeof render, 'function', tagName + ' missing SSR export');
      assert.equal(typeof entry[name], 'function', tagName + ' missing constructor ' + name);
      if (tagName === 'open-input') {
        const moduleUrl = new URL(path, origin + '@openelement/ui/');
        assert(delivery.styles?.length);
        const styles = delivery.styles.map((file) => new URL(file, moduleUrl).pathname);
        drafts = ['draft', 'override', 'cleared']
          .map((name) =>
            render(
              { name, label: name, value: 'abc', required: true },
              undefined,
              undefined,
              styles,
            ),
          )
          .join('');
      }
      assert.deepEqual(
        [...entry[name].observedAttributes].sort(),
        attributes.map((attr: { name: string }) => attr.name).sort(),
        tagName + ' observed attributes',
      );
      for (const field of members)
        assert(field.name in entry[name].prototype, tagName + ' missing property ' + field.name);
    }
  }
  console.log('PASS packaged-ui CEM paths and named constructors');
  const entries = cem.modules.flatMap((module: { declarations: unknown[] }) => module.declarations);
  const block = entries.find((entry: { tagName: string }) => entry.tagName === 'open-code-block');
  if (
    entries.length !== 6 ||
    !block?.members.some((member: { name: string }) => member.name === 'copyLabel') ||
    block.attributes?.some((attr: { name: string }) => attr.name === 'copyLabel')
  ) {
    throw new Error('Expected six UI entries and property-only copyLabel');
  }
  writeFileSync(
    join(tmp, 'main.ts'),
    `import {
  OpenButton, OpenCodeBlock, OpenInput, OpenThemeToggle, manifest,
} from '@openelement/ui';
import OpenDialog from '@openelement/ui/open-dialog';
import OpenDropdown from '@openelement/ui/open-dropdown';
import { createLogger, type Logger, type ReadonlySignal } from '@openelement/element';
import type { JSX } from '@openelement/element/jsx-runtime';

${entries
  .map(
    ({ name, tagName, members }: { name: string; tagName: string; members: { name: string }[] }) =>
      `import { ${name} } from '@openelement/ui/${tagName}';
customElements.define('${tagName}', ${name});
type ${name}Fields = Pick<${name}, ${members.map((field) => JSON.stringify(field.name)).join(' | ') || 'never'}>;`,
  )
  .join('\n')}
new OpenCodeBlockElement().copyLabel = 'Copy code';
new OpenDropdownElement().anchorName = '--menu';
const log: Logger = createLogger('consumer');
log.info('ui consumer booted');

const label: ReadonlySignal<string> = null as unknown as ReadonlySignal<string>;
void label;

const authoredComponents = [
  OpenButton, OpenCodeBlock, OpenInput, OpenThemeToggle, OpenDialog, OpenDropdown,
] as const;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends
  (<T>() => T extends B ? 1 : 2) ? true : false;
type Assert<T extends true> = T;
type ReturnsJsx<Component extends (props: never) => unknown> =
  Component extends unknown ? Equal<ReturnType<Component>, JSX.Element> : never;
type ComponentReturns = Assert<ReturnsJsx<(typeof authoredComponents)[number]>>;
const buttonVariant: Parameters<typeof OpenButton>[0]['variant'] = 'primary';
void [authoredComponents, buttonVariant];
if (manifest.packageName !== '@openelement/ui') throw new Error('unexpected UI manifest');
`,
  );
  writeFileSync(
    join(tmp, 'tsconfig.json'),
    formatJson({
      compilerOptions: {
        strict: true,
        skipLibCheck: false,
        noEmit: true,
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        target: 'ES2022',
        lib: ['ES2022', 'DOM', 'DOM.Iterable'],
        types: [],
      },
      include: ['./main.ts'],
    }),
  );
  const types = await runProcess(
    'node',
    ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json'],
    tmp,
    { timeoutMs: TYPES_TIMEOUT_MS },
  );
  if (!types.success) throw new Error(`Packed UI consumer typecheck failed:\n${types.output}`);
  console.log(
    'PASS packaged-ui types — fresh TypeScript consumer typechecks against the packed UI declarations',
  );

  const problems: string[] = [];
  const entryPaths: string[] = [];
  // Pure-CSS asset exports ship verbatim for consumer Tailwind @theme builds
  // and carry no declarations by nature — the same carve-out the artifact
  // scan and attw run apply (check-package-artifacts.ts cssExportSubpaths).
  const cssSubpaths = new Set(cssExportSubpaths(pkgJson.exports));
  for (const [subpath, conditions] of Object.entries(pkgJson.exports ?? {})) {
    if (cssSubpaths.has(subpath) || subpath === './agent-docs.json') continue;
    const cond = conditions as Record<string, string>;
    const typesTarget = cond.types;
    if (typeof typesTarget !== 'string') {
      problems.push(`export '${subpath}' has no types condition`);
      continue;
    }
    entryPaths.push(join(uiDir, typesTarget));
  }
  // The shared packed-declaration walker: leak scan over every specifier,
  // resolution over type-bearing edges only (same semantics as the router and
  // element legs).
  const { modules, problems: walkProblems } = walkPackedDeclarations({ entries: entryPaths });
  problems.push(...walkProblems);
  if (problems.length > 0) {
    throw new Error(`Packed @openelement/ui declaration graph violations:\n${problems.join('\n')}`);
  }
  console.log(`PASS packaged-ui declarations — ${modules} declaration modules resolved clean`);
  assert(drafts, 'missing SSR input fixture');
  await proveUiBrowser(tmp, cem, drafts);
} finally {
  await rm(tmp, { recursive: true });
}
