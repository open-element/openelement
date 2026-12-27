import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'vite';
import { expect, test } from 'vitest';
import { element } from '../src/vite.ts';
import { normalizeDefinedElement } from '../src/internal/compiler/defined-element.ts';

test('declarations retain explicit root and property options', () => {
  const result = normalizeDefinedElement(
    "import { defineElement as declare } from '@openelement/element'; " +
      'function Widget(props: { label: string }) { return <p>{props.label}</p> } ' +
      "export const WidgetElement = declare(Widget, {tag:'test-widget', shadow:{mode:'closed'}, props:{label:{reflect:true}}});",
    'widget.tsx',
  );
  expect(result).toMatchObject({ tag: 'test-widget', root: 'closed', named: 'WidgetElement' });
  expect(result?.source).toContain('"label":{"default":"","reflect":true}');
});

test('standalone defineElement compiles, registers and updates in a browser', async () => {
  const parent = join(process.cwd(), 'www', '.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'beta3-element-'));
  const browser = await chromium.launch();
  try {
    await writeFile(
      join(root, 'counter.tsx'),
      `
import { defineElement, signal } from '@openelement/element';
function Counter(props: { label: string }) {
  const count = signal(0);
  return <button onClick={() => count.value++}>{props.label}: {count.value}</button>;
}
export const CounterElement = defineElement(Counter, {
  tag: 'beta3-counter', props: { label: { reflect: true } }
});
`,
    );
    await writeFile(
      join(root, 'entry.ts'),
      "import { CounterElement } from './counter.tsx'; window.CounterElement = CounterElement;",
    );
    const output = await build({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [element()],
      build: {
        write: false,
        minify: false,
        rollupOptions: { input: join(root, 'entry.ts'), output: { format: 'iife' } },
      },
    });
    const code = (Array.isArray(output) ? output : [output])
      .flatMap((item) => item.output)
      .filter((item) => item.type === 'chunk')
      .map((item) => item.code)
      .join('\n');
    const page = await browser.newPage();
    await page.setContent('<beta3-counter label="Count"></beta3-counter>');
    await page.addScriptTag({ content: code });
    const button = page.locator('beta3-counter button');
    await expect.poll(() => button.textContent()).toBe('Count: 0');
    await button.click();
    await expect.poll(() => button.textContent()).toBe('Count: 1');
    await page.locator('beta3-counter').evaluate((el) => el.setAttribute('label', 'Total'));
    await expect.poll(() => button.textContent()).toBe('Total: 1');
  } finally {
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
