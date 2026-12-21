/** Check the installed guides and their declared DOM surface in a clean browser realm. */
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import type { CustomElementsManifest } from '../../packages/ui/tools/generate-cem.ts';
import { verifyManual } from './pack-surface-scan.ts';

// Execute only the trusted example below. Dependency records are inputs to comparison.
export function codeBlockExample(modules: string) {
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

export async function checkUiContract(page: Page, cem: CustomElementsManifest) {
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
