/**
 * Browser truth for the RETAINED WebKit #604 upgrade-repair workaround
 * (A18-03 pilot 2 remediation; the retirement attempt `6526e23e5` was
 * falsified by the independent Round-10 verification, `r10-verify-webkit.md`,
 * and is NOT integrated).
 *
 * The workaround repairs custom elements that WebKit 26.4 permanently skips
 * when their subtree is adopted out of the parser-inert DOMParser document
 * into an imperatively created shadow root whose host is an unupgraded custom
 * element. The platform gap is host-kind dependent: a plain host upgrades
 * natively, a custom-element host does not, and neither `customElements.upgrade()`
 * nor re-inserting the host repairs it — only re-inserting the nested element
 * (what `morph-webkit-fix.ts` does) does.
 *
 * These are the three real product paths the deletion changed on webkit 26.4
 * (`product-differential-{base,branch}.json`: 3/24 engine×scenario pairs
 * differ, all of them these rows on webkit):
 *
 *   1. s7 — morph inserts a NEW defined custom-element host whose incoming DSD
 *      shadow content contains an already-defined custom element (the
 *      post-morph `repairShadowUpgrades(created)` shape);
 *   2. s8 — the same insert path, with the nested definition landing with the
 *      island module load (the `form-enhancement-loader.ts` `onIslandLoaded`
 *      hook: `enhance.repairUpgrades(doc)`, the shape the deleted hook served);
 *   3. s5 — hydrated-island replacement whose incoming DSD carries an
 *      already-defined nested element (the post-swap repair shape).
 *
 * Falsification value: green on the current tree (workaround present), red on
 * webkit 26.4 if the repair pass is stubbed out — measured on 2026-12-01 by
 * making `repairShadowUpgrades`/`repairUpgrades` no-ops in a scratch tree: the
 * three rows above failed on webkit while the two controls below stayed green
 * (restored tree: all rows green on chromium/firefox/webkit).
 *
 * Non-vacuity controls (same file, same engines):
 *   - a plain-element DSD host upgrades natively, so an upgrade IS observable
 *     in a created shadow root when the repair is not what supplies it;
 *   - a definition never upgrades a parser-inert element that is never
 *     adopted, while adopting that same element into the live light DOM does
 *     upgrade it — so the `instanceof`/counter assertions can read both
 *     outcomes and are not vacuous.
 *
 * LOCAL: launches the Playwright chromium/firefox/webkit builds (the three
 * recorded qualified builds); an engine whose build is not installed is
 * skipped cleanly, exactly like the Chromium-only walker suite in this
 * project. The morph composition is bundled from source exactly as
 * `enhance-client.ts` wires it (no fake DOM, no repair stub).
 */
import { nativeScopedDsd } from '../../../tools/lib/scoped-dsd-probe.ts';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { build } from 'vite';
import { chromium, firefox, webkit, type Browser, type BrowserType } from 'playwright';

const ssgSource = fileURLToPath(new URL('../src/vite/internal/ssg/', import.meta.url));

interface Bundle {
  readonly code: string;
  readonly file: string;
}

let tempDir = '';
let morph: Bundle;

function writeEntry(directory: string): string {
  const entry = join(directory, 'morph-entry.ts');
  writeFileSync(
    entry,
    [
      `import { createMorphAlign } from ${JSON.stringify(join(ssgSource, 'morph-align.ts'))};`,
      `import { createMorphWebkitFix } from ${JSON.stringify(join(ssgSource, 'morph-webkit-fix.ts'))};`,
      `import { createIslandLifecycle } from ${JSON.stringify(join(ssgSource, 'island-lifecycle.ts'))};`,
      `import { createMorphFocusRestore } from ${JSON.stringify(join(ssgSource, 'morph-focus-restore.ts'))};`,
      `import { createMorphScrollRestore } from ${JSON.stringify(join(ssgSource, 'morph-scroll-restore.ts'))};`,
      `export { createEnhanceClient } from ${JSON.stringify(join(ssgSource, 'enhance-client.ts'))};`,
      '',
      '// The real product composition: `enhance-client.ts` wires the same',
      '// factories with the same dependencies. `webkit` is returned so the test',
      '// can drive the island-loaded hook (`form-enhancement-loader.ts`',
      '// `onIslandLoaded` calls `enhance.repairUpgrades(doc)`).',
      'export function createBrowserMorph(win, doc, tags) {',
      '  const webkit = createMorphWebkitFix({ win });',
      '  const morph = createMorphAlign({',
      '    log: { warn() {} },',
      '    win,',
      '    doc,',
      '    tags,',
      '    webkit,',
      '    islands: createIslandLifecycle({ observeVisible() {} }),',
      '    focus: createMorphFocusRestore({ doc }),',
      '    scroll: createMorphScrollRestore({ win }),',
      '  });',
      '  return { morph, webkit };',
      '}',
      '',
    ].join('\n'),
  );
  return entry;
}

async function bundleMorph(directory: string): Promise<Bundle> {
  const entry = writeEntry(directory);
  const result = await build({
    configFile: false,
    root: directory,
    logLevel: 'silent',
    build: {
      write: false,
      minify: false,
      lib: { entry, formats: ['iife'], name: '__oeMorph' },
    },
  });
  const bundle = Array.isArray(result) ? result[0]! : result;
  if (!('output' in bundle)) throw Error('unexpected morph build watcher');
  const output = bundle.output;
  const chunk = output.find((item) => item.type === 'chunk');
  if (chunk === undefined) throw new Error('missing morph browser chunk');
  const file = join(directory, 'morph.js');
  writeFileSync(file, chunk.code);
  return { code: chunk.code, file };
}

interface EngineCase {
  readonly name: string;
  readonly type: BrowserType;
}

const ENGINES: readonly EngineCase[] = [
  { name: 'chromium', type: chromium },
  { name: 'firefox', type: firefox },
  { name: 'webkit', type: webkit },
];

/** The page-global the bundled composition exposes (see writeEntry). */
interface MorphApi {
  readonly morph: {
    readonly morphDocument: (
      html: string,
      form: HTMLFormElement | null,
      regionName: string | null,
    ) => boolean;
  };
  readonly webkit: {
    readonly repairUpgrades: (doc: Document) => void;
  };
}

interface MorphScope extends Window {
  readonly __oeMorph: {
    readonly createEnhanceClient: typeof import('../src/vite/internal/ssg/enhance-client.ts').createEnhanceClient;
    readonly createBrowserMorph: (win: Window, doc: Document, tags: string[]) => MorphApi;
  };
}

function installed(type: BrowserType): boolean {
  try {
    return existsSync(type.executablePath());
  } catch {
    return false;
  }
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-webkit-p604-pin-'));
  morph = await bundleMorph(tempDir);
}, 60_000);

afterAll(() => {
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

for (const engine of ENGINES) {
  describe.skipIf(!installed(engine.type))(`#604 upgrade repair pin (${engine.name})`, () => {
    let browser: Browser;

    beforeAll(async () => {
      browser = await engine.type.launch({ headless: true });
    });

    afterAll(async () => {
      await browser?.close();
    });

    async function freshPage(
      html = '<!doctype html><html><body></body></html>',
    ): Promise<import('playwright').Page> {
      const page = await browser.newPage();
      await page.setContent(html);
      return page;
    }

    for (const mode of ['body', 'region', 'slotted region']) {
      const region = mode !== 'body';
      const slotted = mode === 'slotted region';
      test(`422 introduces a scoped owner without replaying the POST (${mode})`, async () => {
        const page = await browser.newPage();
        const requests: string[] = [];
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          await page.route('https://fixture.test/**', (route) => {
            const method = route.request().method();
            requests.push(method);
            const echo = method === 'POST';
            const form =
              '<form data-open-enhance method="post"><input><button>Send</button></form>';
            const owner = `<x-owner><template shadowrootmode="open" shadowrootcustomelementregistry shadowrootdelegatesfocus>
              <x-local>Error 422</x-local><script>throw Error('executed')</script>
              <div><template shadowrootmode="open"><script>throw Error('nested script')</script></template></div>
            <slot></slot></template>${slotted ? form : ''}</x-owner>`;
            return route.fulfill({
              status: echo ? 422 : 200,
              contentType: 'text/html',
              body: `${slotted ? '<div><template shadowrootmode="open" shadowrootcustomelementregistry></template></div>' : ''}
                <main><template shadowrootmode="open">
                <section ${region ? 'data-open-region="summary"' : ''}>
                  ${slotted ? '' : form}
                  ${echo ? owner : region ? `<x-owner data-placeholder>${slotted ? form : ''}</x-owner>` : ''}
                </section>
                ${region && echo ? '<x-outside></x-outside>' : ''}
              </template></main>`,
            });
          });
          await page.goto('https://fixture.test/');
          await page.addScriptTag({ path: morph.file });
          const scoped = await nativeScopedDsd(page);
          await page.evaluate((scoped) => {
            class Unexpected extends HTMLElement {
              constructor() {
                super();
                throw Error('unexpected upgrade: ' + this.localName);
              }
            }
            customElements.define('x-outside', Unexpected);
            if (scoped) customElements.define('x-local', class extends Unexpected {});
            class Owner extends HTMLElement {
              constructor() {
                super();
                if (
                  !this.hasAttribute('data-placeholder') &&
                  (!this.isConnected || !this.shadowRoot)
                )
                  throw Error('early owner upgrade');
              }
            }
            customElements.define('x-owner', Owner);
            (window as unknown as MorphScope).__oeMorph.createEnhanceClient({
              win: window,
              doc: document,
              tags: [],
              log: console,
              actionHeader: 'test',
              observeVisible() {},
            });
          }, scoped);
          await page.fill('input', 'typed');
          const input = await page.locator('input').evaluateHandle((el) => el);
          await page.click('button');
          await expect.poll(() => page.locator('x-local').allTextContents()).toEqual(['Error 422']);
          expect(await input.evaluate((el) => el.isConnected)).toBe(true);
          expect(await page.inputValue('input')).toBe('typed');
          if (scoped) {
            expect(
              await page.locator('x-owner').evaluate((host) => {
                const root = host.shadowRoot!;
                const leaf = root.querySelector('x-local')!;
                const deferred =
                  host instanceof customElements.get('x-owner')! &&
                  root.customElementRegistry === null &&
                  !root.clonable &&
                  root.delegatesFocus;
                const registry = new CustomElementRegistry();
                class Local extends HTMLElement {}
                registry.define('x-local', Local);
                registry.initialize(root);
                registry.upgrade(root);
                return deferred && leaf instanceof Local;
              }),
            ).toBe(true);
          }
          expect(requests).toEqual(['GET', 'POST']);
          expect(errors).toEqual([]);
        } finally {
          await page.close();
        }
      });
    }

    for (const peer of ['light', 'shadow']) {
      test(`422 stays inside the submitting shadow tree beside a same-named ${peer} region`, async () => {
        const page = await browser.newPage();
        const requests: string[] = [];
        try {
          await page.route('https://fixture.test/**', (route) => {
            const request = route.request();
            requests.push(request.method());
            const echo = request.method() === 'POST';
            const form = (key: string) =>
              `<form method="post" data-open-enhance data-open-region="card"><input name="draft">` +
              `<button>Save</button><output>${key}${echo ? ' rejected' : ''}</output></form>`;
            const card = (key: string) =>
              `<article id="${key}"><template shadowrootmode="open"><section id="editor">` +
              `<template shadowrootmode="open">${form(key)}</template></section></template></article>`;
            return route.fulfill({
              status: echo ? 422 : 200,
              contentType: 'text/html',
              body: (peer === 'light' ? form('first') : card('first')) + card('second'),
            });
          });
          await page.goto('https://fixture.test/');
          await page.addScriptTag({ path: morph.file });
          await page.evaluate(() => {
            (window as unknown as MorphScope).__oeMorph.createEnhanceClient({
              win: window,
              doc: document,
              tags: [],
              log: console,
              actionHeader: 'test',
              observeVisible() {},
            });
          });
          const draft = page.locator('#second input');
          await draft.fill('typed');
          const input = await draft.evaluateHandle((el) => el);
          await page.click('#second button');
          await expect
            .poll(() => page.locator('#second output').textContent())
            .toBe('second rejected');
          expect(await page.locator('output').allTextContents()).toEqual([
            'first',
            'second rejected',
          ]);
          expect(await input.evaluate((el) => el.isConnected)).toBe(true);
          expect(await draft.inputValue()).toBe('typed');
          expect(requests).toEqual(['GET', 'POST']);
        } finally {
          await page.close();
        }
      });
    }

    test('scoped DSD preserves local upgrades and input through repeated morphs and repair', async () => {
      const section = (id: string) =>
        `<section id="${id}"><template shadowrootmode="open" shadowrootcustomelementregistry>` +
        `<form data-open-region="card"><x-sample>${id}</x-sample><input></form></template></section>`;
      const html = section('First') + section('Second');
      const page = await freshPage(html);
      try {
        await page.addScriptTag({ path: morph.file });
        const scoped = await nativeScopedDsd(page);
        const facts = await page.evaluate((html) => {
          const client = (window as unknown as MorphScope).__oeMorph.createBrowserMorph(
            window,
            document,
            [],
          );
          const root = document.getElementById('Second')!.shadowRoot!;
          const first = root.querySelector('x-sample')!;
          const echo = html.replace('>Second<', '>Error 422<');
          const update = () => {
            if (
              !client.morph.morphDocument(echo, root.querySelector('form'), 'card') ||
              first.textContent !== 'Error 422'
            )
              throw Error('wrong region');
          };
          (window as unknown as MorphScope).__oeMorph.createEnhanceClient({
            win: window,
            doc: document,
            tags: [],
            log: console,
            actionHeader: 'test',
            observeVisible() {},
          });
          const assertNative = (form: HTMLFormElement) => {
            form.method = 'post';
            form.setAttribute('data-open-enhance', '');
            if (!form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true })))
              throw Error('unsafe morph should keep the native POST');
          };
          root.host.removeAttribute('id');
          assertNative(root.querySelector('form')!);
          root.host.id = 'Second';
          if (root.customElementRegistry === undefined) {
            update();
            return first.textContent;
          }
          if (client.morph.morphDocument(html, null, null))
            throw Error('deferred root was morphed');
          const form = document.body.appendChild(document.createElement('form'));
          assertNative(form);
          document.body.setAttribute('data-open-region', 'outer');
          assertNative(form);
          let globals = 0,
            connects = 0;
          customElements.define(
            'x-sample',
            class extends HTMLElement {
              connectedCallback() {
                globals++;
              }
            },
          );
          client.webkit.repairUpgrades(document);
          const registry = new CustomElementRegistry();
          registry.initialize(root);
          class Local extends HTMLElement {
            connectedCallback() {
              connects++;
            }
          }
          registry.define('x-sample', Local);
          registry.upgrade(root);
          const input = root.querySelector('input')!;
          input.value = 'typed';
          client.webkit.repairUpgrades(document);
          update();
          const next = echo.replaceAll('</form>', '<div><x-sample>Added</x-sample></div></form>');
          if (!client.morph.morphDocument(next, root.querySelector('form'), 'card'))
            throw Error('region rejected');
          client.webkit.repairUpgrades(document);
          return [
            globals,
            connects,
            first === root.querySelector('x-sample'),
            first instanceof Local,
            root.querySelector('div x-sample') instanceof Local,
            root.querySelector('input') === input,
            input.value,
          ];
        }, html);
        expect(facts).toEqual(scoped ? [0, 2, true, true, true, true, 'typed'] : 'Error 422');
      } finally {
        await page.close();
      }
    });

    test('morph insert: defined custom-element host with already-defined nested DSD element upgrades (s7)', async () => {
      const page = await freshPage(
        '<!doctype html><html><body><div id="live-root"></div></body></html>',
      );
      try {
        await page.addScriptTag({ path: morph.file });
        const facts = await page.evaluate(() => {
          let clicks = 0;
          class Shell extends HTMLElement {
            connectedCallback() {
              const root = this.shadowRoot;
              if (!root?.delegatesFocus) return;
              root.querySelector('button')!.onclick = () => clicks++;
            }
          }
          customElements.define('oe-p604-shell', Shell);
          let constructed = 0;
          let connected = 0;
          class ChildDefined extends HTMLElement {
            constructor() {
              super();
              constructed++;
            }
            connectedCallback() {
              connected++;
            }
          }
          customElements.define('oe-p604-child', ChildDefined);
          const scope = window as unknown as MorphScope;
          const client = scope.__oeMorph.createBrowserMorph(window, document, []);
          // A NEW custom-element host carrying DSD is inserted by the morph;
          // its shadow content holds an already-defined custom element.
          const ok = client.morph.morphDocument(
            '<!doctype html><html><head><title>morph</title></head><body>' +
              '<div id="live-root"><oe-p604-shell data-state="ssr">' +
              '<template shadowrootmode="open" shadowrootdelegatesfocus><button>Activate</button><oe-p604-child></oe-p604-child></template>' +
              '</oe-p604-shell></div></body></html>',
            null,
            null,
          );
          const host = document.querySelector('oe-p604-shell') as HTMLElement | null;
          const inner = host?.shadowRoot?.querySelector('oe-p604-child') ?? null;
          const button = host?.shadowRoot?.querySelector('button');
          host?.focus();
          button?.click();
          return {
            ok,
            delegated: !!button && host?.shadowRoot?.activeElement === button,
            clicks,
            dsdInstantiated: host?.shadowRoot !== null,
            hostUpgraded: host instanceof Shell,
            innerUpgraded: inner instanceof ChildDefined,
            constructed,
            connected,
            inCreatedShadow: inner?.getRootNode() === host?.shadowRoot,
          };
        });
        expect(facts).toEqual({
          ok: true,
          delegated: true,
          clicks: 1,
          dsdInstantiated: true,
          hostUpgraded: true,
          innerUpgraded: true,
          constructed: 1,
          connected: 1,
          inCreatedShadow: true,
        });
      } finally {
        await page.close();
      }
    });

    test('morph insert: nested definition landing with the island module load upgrades via the island-loaded hook (s8)', async () => {
      const page = await freshPage(
        '<!doctype html><html><body><div id="live-root"></div></body></html>',
      );
      try {
        await page.addScriptTag({ path: morph.file });
        const facts = await page.evaluate(async () => {
          class ShellLate extends HTMLElement {}
          customElements.define('oe-p604-shell-late', ShellLate);
          const scope = window as unknown as MorphScope & {
            __p604Constructed?: number;
            __p604Connected?: number;
          };
          const client = scope.__oeMorph.createBrowserMorph(window, document, []);
          // Same insert path as s7, but the nested element's definition lands
          // with the island module load (the B2/deferred-island shape).
          const ok = client.morph.morphDocument(
            '<!doctype html><html><head><title>morph</title></head><body>' +
              '<div id="live-root"><oe-p604-shell-late data-state="ssr">' +
              '<template shadowrootmode="open">' +
              '<oe-p604-child-late></oe-p604-child-late>' +
              '</template></oe-p604-shell-late></div></body></html>',
            null,
            null,
          );
          const host = document.querySelector('oe-p604-shell-late') as HTMLElement | null;
          const inner = host?.shadowRoot?.querySelector('oe-p604-child-late') as HTMLElement | null;
          const definedBefore = customElements.get('oe-p604-child-late') !== undefined;
          const innerWasPlain = inner !== null && inner.constructor === HTMLElement;
          const inCreatedShadow = inner?.getRootNode() === host?.shadowRoot;
          // A genuine module load defines the late nested element.
          const moduleSource =
            'class ChildLate extends HTMLElement {' +
            '  constructor() { super(); window.__p604Constructed = (window.__p604Constructed ?? 0) + 1; }' +
            '  connectedCallback() { window.__p604Connected = (window.__p604Connected ?? 0) + 1; }' +
            '}' +
            "customElements.define('oe-p604-child-late', ChildLate);";
          const url = URL.createObjectURL(new Blob([moduleSource], { type: 'text/javascript' }));
          // A genuine module load; `new Function` keeps the test transform from
          // rewriting this dynamic import() into its SSR helper.
          const loadModule = new Function('specifier', 'return import(specifier)') as (
            specifier: string,
          ) => Promise<unknown>;
          await loadModule(url);
          URL.revokeObjectURL(url);
          // The product island-loaded hook: `form-enhancement-loader.ts`
          // `onIslandLoaded` calls `enhance.repairUpgrades(doc)`.
          client.webkit.repairUpgrades(document);
          const childCtor = customElements.get('oe-p604-child-late') as typeof HTMLElement;
          return {
            ok,
            dsdInstantiated: host?.shadowRoot !== null,
            hostUpgraded: host instanceof ShellLate,
            definedBefore,
            innerWasPlain,
            inCreatedShadow,
            innerUpgraded: inner instanceof childCtor,
            constructed: scope.__p604Constructed ?? 0,
            connected: scope.__p604Connected ?? 0,
          };
        });
        expect(facts).toEqual({
          ok: true,
          dsdInstantiated: true,
          hostUpgraded: true,
          definedBefore: false,
          innerWasPlain: true,
          inCreatedShadow: true,
          innerUpgraded: true,
          constructed: 1,
          connected: 1,
        });
      } finally {
        await page.close();
      }
    });

    test('hydrated-island replacement with already-defined nested DSD element upgrades (s5)', async () => {
      const page = await freshPage();
      try {
        await page.addScriptTag({ path: morph.file });
        const facts = await page.evaluate(() => {
          class IslandShell extends HTMLElement {}
          customElements.define('oe-p604-island-h', IslandShell);
          let constructed = 0;
          let connected = 0;
          class NestedDefined extends HTMLElement {
            constructor() {
              super();
              constructed++;
            }
            connectedCallback() {
              connected++;
            }
          }
          customElements.define('oe-p604-defined3', NestedDefined);
          const oldEl = document.createElement('oe-p604-island-h');
          oldEl.setAttribute('data-state', 'live');
          document.body.append(oldEl);
          const oldRoot = oldEl.attachShadow({ mode: 'open' });
          oldRoot.append(document.createElement('p'));
          const scope = window as unknown as MorphScope;
          const client = scope.__oeMorph.createBrowserMorph(window, document, ['oe-p604-island-h']);
          // The hydrated island's surface changed: the incoming DSD carries an
          // already-defined nested element, so the morph replaces the host.
          const ok = client.morph.morphDocument(
            '<!doctype html><html><head><title>morph</title></head><body>' +
              '<oe-p604-island-h data-state="incoming">' +
              '<template shadowrootmode="open">' +
              '<oe-p604-defined3></oe-p604-defined3>' +
              '</template></oe-p604-island-h></body></html>',
            null,
            null,
          );
          const live = document.querySelector('oe-p604-island-h') as HTMLElement | null;
          const inner = live?.shadowRoot?.querySelector('oe-p604-defined3') ?? null;
          return {
            ok,
            replaced: live !== oldEl,
            oldDetached: !oldEl.isConnected,
            newInDocument: live?.isConnected === true,
            dsdInstantiated: live?.shadowRoot !== null,
            innerUpgraded: inner instanceof NestedDefined,
            constructed,
            connected,
            inNewShadow: inner?.getRootNode() === live?.shadowRoot,
          };
        });
        expect(facts).toEqual({
          ok: true,
          replaced: true,
          oldDetached: true,
          newInDocument: true,
          dsdInstantiated: true,
          innerUpgraded: true,
          constructed: 1,
          connected: 1,
          inNewShadow: true,
        });
      } finally {
        await page.close();
      }
    });

    test('control: a plain-element DSD host upgrades natively (upgrade assertion is not vacuous)', async () => {
      const page = await freshPage(
        '<!doctype html><html><body><div id="live-root"></div></body></html>',
      );
      try {
        await page.addScriptTag({ path: morph.file });
        const facts = await page.evaluate(() => {
          let constructed = 0;
          let connected = 0;
          class ControlChild extends HTMLElement {
            constructor() {
              super();
              constructed++;
            }
            connectedCallback() {
              connected++;
            }
          }
          customElements.define('oe-p604-control-child', ControlChild);
          const scope = window as unknown as MorphScope;
          const client = scope.__oeMorph.createBrowserMorph(window, document, []);
          // Same morph insert path and created shadow root, but the host is a
          // PLAIN element: the platform upgrades the nested element natively
          // on adoption (factor C of the verifier's isolation probe), so this
          // row must stay green even without any repair.
          const ok = client.morph.morphDocument(
            '<!doctype html><html><head><title>morph</title></head><body>' +
              '<div id="live-root"><div id="control-host">' +
              '<template shadowrootmode="open">' +
              '<oe-p604-control-child></oe-p604-control-child>' +
              '</template></div></div></body></html>',
            null,
            null,
          );
          const host = document.getElementById('control-host');
          const inner = host?.shadowRoot?.querySelector('oe-p604-control-child') ?? null;
          return {
            ok,
            dsdInstantiated: host?.shadowRoot != null,
            innerUpgraded: inner instanceof ControlChild,
            constructed,
            connected,
            inCreatedShadow: inner?.getRootNode() === host?.shadowRoot,
          };
        });
        expect(facts).toEqual({
          ok: true,
          dsdInstantiated: true,
          innerUpgraded: true,
          constructed: 1,
          connected: 1,
          inCreatedShadow: true,
        });
      } finally {
        await page.close();
      }
    });

    test('control: a definition never upgrades an unadopted parser-inert element (registry assertion is not vacuous)', async () => {
      const page = await freshPage();
      try {
        const facts = await page.evaluate(() => {
          let constructed = 0;
          let connected = 0;
          class InertControl extends HTMLElement {
            constructor() {
              super();
              constructed++;
            }
            connectedCallback() {
              connected++;
            }
          }
          customElements.define('oe-p604-inert-control', InertControl);
          const parsed = new DOMParser().parseFromString(
            '<oe-p604-inert-control></oe-p604-inert-control>',
            'text/html',
          );
          const inert = parsed.querySelector('oe-p604-inert-control') as HTMLElement | null;
          const upgradedWhileInert = inert instanceof InertControl;
          const constructedWhileInert = constructed;
          // Adopting the same element into the live light DOM does upgrade it,
          // so the negative result above is the foreign document, not a
          // broken assertion.
          document.body.append(inert as HTMLElement);
          return {
            inertFound: inert !== null,
            upgradedWhileInert,
            constructedWhileInert,
            adoptedUpgraded: inert instanceof InertControl,
            adoptedConstructed: constructed,
            adoptedConnected: connected,
          };
        });
        expect(facts).toEqual({
          inertFound: true,
          upgradedWhileInert: false,
          constructedWhileInert: 0,
          adoptedUpgraded: true,
          adoptedConstructed: 1,
          adoptedConnected: 1,
        });
      } finally {
        await page.close();
      }
    });
  });
}
