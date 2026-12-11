/**
 * A property commit refreshes only the dependent conditional branches and
 * slots, including when the island reclaims existing DOM.
 */

import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const MOUNT_TAG = 'oe-condition-props-mount';
const CLAIM_TAG = 'oe-condition-props-claim';
const MOUNT_FILE = 'app/islands/condition-props-mount.tsx';
const CLAIM_FILE = 'app/islands/condition-props-claim.tsx';

function sidecar(properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    "  hydrate: 'idle',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

const MOUNT_SOURCE =
  sidecar(
    "open: { default: false }, title: { default: 'A' }, " +
      "items: { attribute: false, default: [{ id: 'i1', body: 'one' }] }",
  ) +
  'function BranchChild(props: { title: string }) {\n' +
  '  const runs = (globalThis.__oeBranchChildRuns = (globalThis.__oeBranchChildRuns ?? 0) + 1);\n' +
  '  return <span id="branch-static">{props.title}:{runs}</span>;\n' +
  '}\n' +
  'function ConditionPropsMount(props: {\n' +
  '  open: boolean;\n' +
  '  title: string;\n' +
  '  items: Array<{ id: string; body: string }>;\n' +
  '}) {\n' +
  '  return (\n' +
  '    <div>\n' +
  '      <h1>{props.title}</h1>\n' +
  '      {props.open ? (\n' +
  '        <section id="branch"><BranchChild title={props.title} /></section>\n' +
  '      ) : null}\n' +
  '      <ul>{props.items.map((item) => <li key={item.id}>{item.body}</li>)}</ul>\n' +
  '    </div>\n' +
  '  );\n' +
  '}\n' +
  'export default ConditionPropsMount;\n';

const CLAIM_SOURCE =
  sidecar("open: { default: false }, title: { default: 'A' }") +
  "import { onConnect } from '@openelement/element/lifecycle';\n" +
  'function ConditionPropsClaim(props: { open: boolean; title: string }) {\n' +
  '  onConnect(() => { globalThis.__oeConditionHooks?.push(props.open); });\n' +
  '  return (\n' +
  '    <div>\n' +
  '      <h1>{props.title}</h1>\n' +
  '      {props.open ? <section id="branch"><span id="branch-static">on</span></section> : null}\n' +
  '    </div>\n' +
  '  );\n' +
  '}\n' +
  'export default ConditionPropsClaim;\n';

interface PageHost extends HTMLElement {
  open: boolean;
  title: string;
  items: Array<{ id: string; body: string }>;
}
interface PageWindow {
  __oeMounted: { Element: CustomElementConstructor };
  __oeClaimed: {
    Element: CustomElementConstructor;
    ConditionPropsClaim__ssrHost: (props: unknown, lightChildren?: string) => string;
  };
  __oeTick: () => Promise<void>;
  __oeBranchChildRuns?: number;
  __oeConditionHooks?: boolean[];
  __oeErrors: string[];
}
declare global {
  interface Window extends PageWindow {}
}

let browser: Browser;
let tempDir = '';
let mountBundle = '';
let claimBundle = '';

async function buildBundle(input: {
  readonly name: string;
  readonly globalName: string;
  readonly code: string;
  readonly component: string;
  readonly extraEntry: readonly string[];
}): Promise<string> {
  const element = join(REPO_ROOT, 'packages/element/src/internal');
  const island = join(tempDir, `${input.name}-island.js`);
  const entry = join(tempDir, `${input.name}-entry.ts`);
  writeFileSync(island, input.code);
  writeFileSync(
    entry,
    [
      `export { default as Element } from './${input.name}-island.js';`,
      ...input.extraEntry,
      `export { createGeneratedElementClass } from ${JSON.stringify(join(element, 'compiled/generated-element/shell.ts'))};`,
      '',
    ].join('\n'),
  );
  const chunk = await buildGeneratedChunk(tempDir, entry, input.globalName);
  const file = join(tempDir, `${input.name}.js`);
  writeFileSync(file, chunk.code);
  return file;
}

const PAGE_SETUP = `
  window.__oeTick = () => new Promise((resolve) => setTimeout(resolve, 0));
  window.__oeErrors = [];
  window.addEventListener('error', (event) => {
    window.__oeErrors.push(event.error && event.error.message ? event.error.message : event.message);
  });
`;

async function openPage(bundle: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ path: bundle });
  await page.addScriptTag({ content: PAGE_SETUP });
  return page;
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'oe-condition-props-'));
  const mount = compileGeneratedElementIfAdmitted(MOUNT_SOURCE, MOUNT_FILE, {
    site: { tag: MOUNT_TAG },
  });
  expect(mount).not.toBeNull();
  const claim = compileGeneratedElementIfAdmitted(CLAIM_SOURCE, CLAIM_FILE, {
    site: { tag: CLAIM_TAG },
  });
  expect(claim).not.toBeNull();
  mountBundle = await buildBundle({
    name: 'mount',
    globalName: '__oeMounted',
    code: mount!.code,
    component: mount!.component,
    extraEntry: [],
  });
  claimBundle = await buildBundle({
    name: 'claim',
    globalName: '__oeClaimed',
    code: claim!.code,
    component: claim!.component,
    extraEntry: [`export { ${claim!.ssrHostExport} } from './claim-island.js';`],
  });
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  if (tempDir !== '') rmSync(tempDir, { recursive: true, force: true });
});

describe('generated-element condition × declared props (Chromium)', () => {
  test('MOUNT: unrelated property writes keep the branch, identity and child setup; a real test change replaces once', async () => {
    const page = await openPage(mountBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const win = window as unknown as PageWindow;
        const mod = win.__oeMounted;
        const tick = win.__oeTick;
        customElements.define(tagName, mod.Element);
        const host = document.createElement(tagName) as PageHost;
        host.open = true;
        host.title = 'A';
        host.items = [{ id: 'i1', body: 'one' }];
        document.body.append(host);
        await tick();
        const shadow = host.shadowRoot!;
        let pending: Array<{ type: string; added: number; removed: number }> = [];
        const observer = new MutationObserver((records) => {
          pending.push(
            ...records.map((record) => ({
              type: record.type,
              added: record.addedNodes.length,
              removed: record.removedNodes.length,
            })),
          );
        });
        observer.observe(shadow, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        await tick();
        pending = [];
        const step = async (label: string, write: () => void) => {
          const beforeBranch = shadow.querySelector('#branch');
          const beforeStatic = shadow.querySelector('#branch-static');
          write();
          await tick();
          const records = pending;
          pending = [];
          return {
            label,
            branchPresent: shadow.querySelector('#branch') !== null,
            branchSame: shadow.querySelector('#branch') === beforeBranch,
            staticSame: shadow.querySelector('#branch-static') === beforeStatic,
            childList: records.filter((record) => record.type === 'childList').length,
            characterData: records.filter((record) => record.type === 'characterData').length,
            title: host.title,
            branchChildRuns: win.__oeBranchChildRuns ?? 0,
            h1: shadow.querySelector('h1')?.textContent ?? null,
          };
        };
        const sameValue = await step('unrelated same-value title', () => {
          host.title = 'A';
        });
        const changedValue = await step('unrelated changed title', () => {
          host.title = 'A2';
        });
        const sameContentArray = await step('unrelated new array, same content', () => {
          host.items = [{ id: 'i1', body: 'one' }];
        });
        const toggleOff = await step('condition test off', () => {
          host.open = false;
        });
        const toggleOn = await step('condition test on', () => {
          host.open = true;
        });
        return {
          sameValue,
          changedValue,
          sameContentArray,
          toggleOff,
          toggleOn,
          errors: win.__oeErrors,
        };
      }, MOUNT_TAG);
      expect(result.errors).toEqual([]);
      // Same-value write: fully inert (shell writeValue equality short-circuit).
      expect(result.sameValue).toMatchObject({
        branchPresent: true,
        branchSame: true,
        staticSame: true,
        childList: 0,
        branchChildRuns: 1,
      });
      // Unrelated CHANGED property: only the text slot may update; the branch
      // nodes keep identity and the branch child setup does NOT run again.
      expect(result.changedValue).toMatchObject({
        branchPresent: true,
        branchSame: true,
        staticSame: true,
        childList: 0,
        branchChildRuns: 1,
        h1: 'A2',
      });
      expect(result.changedValue.characterData).toBeGreaterThan(0);
      // A new array reference with the same content is still NOT a condition change.
      expect(result.sameContentArray).toMatchObject({
        branchPresent: true,
        branchSame: true,
        staticSame: true,
        childList: 0,
        branchChildRuns: 1,
      });
      // The condition test actually changing replaces the branch exactly once;
      // the branch child is created exactly once for the re-opened branch.
      // Removing the branch records the branch subtree's own child removal
      // (SECTION -> BranchChild span) plus the branch node removal (DIV), i.e.
      // two childList records for ONE branch replacement.
      expect(result.toggleOff).toMatchObject({
        branchPresent: false,
        childList: 2,
        branchChildRuns: 1,
      });
      expect(result.toggleOn).toMatchObject({
        branchPresent: true,
        childList: 1,
        branchChildRuns: 2,
      });
    } finally {
      await page.close();
    }
  });

  test('reconnect reclaims the retained branch before refreshing detached prop writes', async () => {
    const page = await openPage(claimBundle);
    try {
      const result = await page.evaluate(async (tag) => {
        window.__oeConditionHooks = [];
        customElements.define(tag, window.__oeClaimed.Element);
        const host = document.createElement(tag) as PageHost;
        host.open = true;
        document.body.append(host);
        await window.__oeTick();
        const heading = host.shadowRoot!.querySelector('h1');
        const hadBranch = host.shadowRoot!.querySelector('#branch') !== null;
        host.remove();
        host.open = false;
        document.body.append(host);
        await window.__oeTick();
        const removedBranch = host.shadowRoot!.querySelector('#branch') === null;
        host.remove();
        host.open = true;
        document.body.append(host);
        await window.__oeTick();
        return {
          hadBranch,
          removedBranch,
          sameHeading: host.shadowRoot!.querySelector('h1') === heading,
          hasBranch: host.shadowRoot!.querySelector('#branch') !== null,
          errors: window.__oeErrors,
          hooks: window.__oeConditionHooks,
        };
      }, CLAIM_TAG);
      expect(result).toEqual({
        hadBranch: true,
        removedBranch: true,
        sameHeading: true,
        hasBranch: true,
        errors: [],
        hooks: [true, false, true],
      });
    } finally {
      await page.close();
    }
  });

  test('CLAIM: the claim-phase subscription ignores unrelated props values and replaces only on a real toggle', async () => {
    const page = await openPage(claimBundle);
    try {
      const result = await page.evaluate(async (tagName) => {
        const win = window as unknown as PageWindow;
        const mod = win.__oeClaimed;
        const tick = win.__oeTick;
        customElements.define(tagName, mod.Element);
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(mod.ConditionPropsClaim__ssrHost({ open: true, title: 'A' }));
        const host = frame.firstElementChild as PageHost;
        // Match the SSR value before the upgrade so the claim's structural
        // adoption is the only work (pre-upgrade own property wins).
        host.title = 'A';
        document.body.append(frame);
        await tick();
        const shadow = host.shadowRoot!;
        const claimed = {
          title: host.title,
          branchPresent: shadow.querySelector('#branch') !== null,
          h1: shadow.querySelector('h1')?.textContent ?? null,
        };
        let pending: Array<{ type: string; added: number; removed: number }> = [];
        const observer = new MutationObserver((records) => {
          pending.push(
            ...records.map((record) => ({
              type: record.type,
              added: record.addedNodes.length,
              removed: record.removedNodes.length,
            })),
          );
        });
        observer.observe(shadow, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        await tick();
        pending = [];
        const beforeBranch = shadow.querySelector('#branch');
        const beforeStatic = shadow.querySelector('#branch-static');
        host.title = 'A2';
        await tick();
        const afterUnrelated = {
          branchPresent: shadow.querySelector('#branch') !== null,
          branchSame: shadow.querySelector('#branch') === beforeBranch,
          staticSame: shadow.querySelector('#branch-static') === beforeStatic,
          childList: pending.filter((record) => record.type === 'childList').length,
          h1: shadow.querySelector('h1')?.textContent ?? null,
        };
        pending = [];
        host.open = false;
        await tick();
        const afterToggleOff = {
          branchPresent: shadow.querySelector('#branch') !== null,
          childList: pending.filter((record) => record.type === 'childList').length,
        };
        pending = [];
        host.open = true;
        await tick();
        const afterToggleOn = {
          branchPresent: shadow.querySelector('#branch') !== null,
          childList: pending.filter((record) => record.type === 'childList').length,
        };
        return { claimed, afterUnrelated, afterToggleOff, afterToggleOn, errors: win.__oeErrors };
      }, CLAIM_TAG);
      expect(result.errors).toEqual([]);
      expect(result.claimed).toEqual({ title: 'A', branchPresent: true, h1: 'A' });
      expect(result.afterUnrelated).toEqual({
        branchPresent: true,
        branchSame: true,
        staticSame: true,
        childList: 0,
        h1: 'A2',
      });
      expect(result.afterToggleOff).toEqual({ branchPresent: false, childList: 1 });
      expect(result.afterToggleOn).toEqual({ branchPresent: true, childList: 1 });
    } finally {
      await page.close();
    }
  });
});
