/**
 * Phase 2B browser proof: inferred typed props, auto-scoped top-level effect
 * (SSR + connect + update + disconnect + reconnect), and the native emit
 * intrinsic across a shadow boundary.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';

function compile(source: string, tag: string) {
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/src/islands/${tag}.tsx`, {
    site: { tag },
  });
  expect(compiled, `${tag} must compile`).not.toBeNull();
  return compiled!;
}

async function bundle(compiled: ReturnType<typeof compile>, component: string, globalName: string) {
  const dir = mkdtempSync(join(tmpdir(), 'oe-phase2b-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled.code);
    const ssr = new RegExp(`export function (${component}__ssr)\\(`).exec(compiled.code);
    writeFileSync(
      join(dir, 'entry.ts'),
      [
        "export { default as GeneratedElement, __oeElementTag } from './island.js';",
        ...(ssr === null ? [] : [`export { ${ssr[1]} } from './island.js';`]),
        '',
      ].join('\n'),
    );
    const chunk = await buildGeneratedChunk(dir, join(dir, 'entry.ts'), globalName);
    return chunk.code;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('typed props without openElement.properties observe, coerce and update reactively', async () => {
  const tag = 'x-inferred-props';
  const source = `
export const openElement = ({ root: 'shadow' });
export default function SeatPicker(props: { price?: number; label?: string; active?: boolean }) {
  return (
    <output id="seat" data-active={String(props.active)}>
      {props.label}:{props.price}:{String(props.active)}
    </output>
  );
}
`;
  const compiled = compile(source, tag);
  expect(compiled.code).toContain(
    '{ name: "price", attribute: "price", type: "number", reflect: false, default: 0 },',
  );
  expect(compiled.code).toContain(
    '{ name: "label", attribute: "label", type: "string", reflect: false, default: () => undefined },',
  );
  expect(compiled.code).toContain(
    '{ name: "active", attribute: "active", type: "boolean", reflect: false, default: false },',
  );
  const code = await bundle(compiled, 'SeatPicker', '__oeInferredProps');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(async (tagName) => {
      const mod = (
        window as unknown as {
          __oeInferredProps: {
            GeneratedElement: CustomElementConstructor;
          };
        }
      ).__oeInferredProps;
      customElements.define(tagName, mod.GeneratedElement);
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
      const host = document.createElement(tagName) as HTMLElement & {
        price: number;
        label: string;
        active: boolean;
      };
      document.body.append(host);
      await tick();
      const output = host.shadowRoot!.querySelector('#seat')!;
      const initial = {
        price: host.price,
        labelUndefined: host.label === undefined,
        active: host.active,
        text: output.textContent,
        observed: [
          ...((host.constructor as { observedAttributes?: readonly string[] }).observedAttributes ??
            []),
        ],
      };
      host.setAttribute('price', '12');
      host.setAttribute('label', 'Seat');
      host.setAttribute('active', '');
      await tick();
      const attributes = {
        price: host.price,
        label: host.label,
        active: host.active,
        text: output.textContent,
        activeAttr: output.getAttribute('data-active'),
      };
      host.setAttribute('price', '7');
      host.removeAttribute('active');
      await tick();
      const changed = {
        price: host.price,
        active: host.active,
        text: output.textContent,
        activeAttr: output.getAttribute('data-active'),
      };
      host.label = 42 as unknown as string;
      host.active = 1 as unknown as boolean;
      await tick();
      const writes = {
        label: host.label,
        active: host.active,
        text: output.textContent,
      };
      host.remove();
      return { initial, attributes, changed, writes };
    }, tag);
    expect(pageErrors).toEqual([]);
    expect(result.initial).toEqual({
      price: 0,
      labelUndefined: true,
      active: false,
      text: ':0:false',
      observed: ['price', 'label', 'active'],
    });
    expect(result.attributes).toEqual({
      price: 12,
      label: 'Seat',
      active: true,
      text: 'Seat:12:true',
      activeAttr: 'true',
    });
    expect(result.changed).toEqual({
      price: 7,
      active: false,
      text: 'Seat:7:false',
      activeAttr: 'false',
    });
    expect(result.writes).toEqual({ label: '42', active: true, text: '42:7:true' });
  } finally {
    await browser.close();
  }
}, 60_000);

test('top-level effect is connection-scoped: skipped at SSR, reactively reruns, cleans up and restarts on reconnect', async () => {
  const tag = 'x-effect-card';
  const source = `
import { effect, signal } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function EffectCard() {
  const count = signal(0);
  effect(() => {
    globalThis.__oeEffectLog.push(count.value);
    return () => { globalThis.__oeEffectCleanup.push(count.value); };
  });
  return <button type="button" onClick={() => count.value++}>Count {count.value}</button>;
}
`;
  const compiled = compile(source, tag);
  const code = await bundle(compiled, 'EffectCard', '__oeComponentEffect');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(async (tagName) => {
      const globals = window as unknown as {
        __oeEffectLog: number[];
        __oeEffectCleanup: number[];
        __oeComponentEffect: {
          GeneratedElement: CustomElementConstructor;
          EffectCard__ssr?: (props: Record<string, unknown>) => string;
        };
      };
      const mod = globals.__oeComponentEffect;
      globals.__oeEffectLog = [];
      globals.__oeEffectCleanup = [];
      customElements.define(tagName, mod.GeneratedElement);
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
      const stripComments = (html: string): string => {
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_COMMENT);
        const comments: Node[] = [];
        while (walker.nextNode()) comments.push(walker.currentNode);
        for (const comment of comments) comment.remove();
        return tpl.innerHTML;
      };
      // SSR runs before any element exists and must not evaluate the effect.
      const ssrHtml = mod.EffectCard__ssr ? stripComments(mod.EffectCard__ssr({})) : null;
      const ssr = {
        html: ssrHtml,
        log: [...globals.__oeEffectLog],
        cleanup: [...globals.__oeEffectCleanup],
      };
      const host = document.createElement(tagName) as HTMLElement;
      document.body.append(host);
      await tick();
      const connected = {
        text: host.textContent,
        log: [...globals.__oeEffectLog],
        cleanup: [...globals.__oeEffectCleanup],
      };
      host.querySelector('button')!.click();
      await tick();
      const updated = {
        text: host.textContent,
        log: [...globals.__oeEffectLog],
        cleanup: [...globals.__oeEffectCleanup],
      };
      host.remove();
      await tick();
      const disconnected = {
        log: [...globals.__oeEffectLog],
        cleanup: [...globals.__oeEffectCleanup],
      };
      document.body.append(host);
      await tick();
      const reconnected = {
        text: host.textContent,
        log: [...globals.__oeEffectLog],
        cleanup: [...globals.__oeEffectCleanup],
      };
      host.querySelector('button')!.click();
      await tick();
      const reconnectedUpdate = {
        text: host.textContent,
        log: [...globals.__oeEffectLog],
        cleanup: [...globals.__oeEffectCleanup],
      };
      host.remove();
      return { ssr, connected, updated, disconnected, reconnected, reconnectedUpdate };
    }, tag);
    expect(pageErrors).toEqual([]);
    expect(result.ssr.log).toEqual([]);
    expect(result.ssr.cleanup).toEqual([]);
    if (result.ssr.html !== null) expect(result.ssr.html).toContain('Count 0');
    expect(result.connected).toEqual({ text: 'Count 0', log: [0], cleanup: [] });
    expect(result.updated).toEqual({ text: 'Count 1', log: [0, 1], cleanup: [1] });
    expect(result.disconnected).toEqual({ log: [0, 1], cleanup: [1, 1] });
    expect(result.reconnected).toEqual({
      text: 'Count 1',
      log: [0, 1, 1],
      cleanup: [1, 1],
    });
    expect(result.reconnectedUpdate).toEqual({
      text: 'Count 2',
      log: [0, 1, 1, 2],
      cleanup: [1, 1, 2],
    });
  } finally {
    await browser.close();
  }
}, 60_000);

test('emit dispatches a bubbling composed native CustomEvent from a shadow host and returns dispatchEvent', async () => {
  const tag = 'x-emit-phase';
  const source = `
import { emit, signal } from '@openelement/element';
export const openElement = ({ root: 'shadow' });
export default function EmitPhase() {
  const result = signal('');
  return (
    <div>
      <button id="emit" type="button" onClick={() => {
        result.value = String(emit('seat-change', { count: 2 }));
      }}>Emit</button>
      <button id="cancel" type="button" onClick={() => {
        result.value = String(emit('cancelable-change', null, { cancelable: true }));
      }}>Cancel</button>
      <output id="result">{result.value}</output>
    </div>
  );
}
`;
  const compiled = compile(source, tag);
  expect(compiled.code).not.toContain('@openelement/element"');
  const code = await bundle(compiled, 'EmitPhase', '__oeEmitPhase');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(async (tagName) => {
      const globals = window as unknown as {
        __oeEmitPhase: { GeneratedElement: CustomElementConstructor };
      };
      customElements.define(tagName, globals.__oeEmitPhase.GeneratedElement);
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
      const host = document.createElement(tagName);
      document.body.append(host);
      const shadow = host.shadowRoot!;
      await tick();
      const seen: Array<Record<string, unknown>> = [];
      document.addEventListener('seat-change', (event) => {
        const detail = (event as CustomEvent).detail as { count: number };
        seen.push({
          type: event.type,
          detail,
          bubbles: event.bubbles,
          composed: event.composed,
          targetIsHost: event.target === host,
          pathIncludesHost: event.composedPath().includes(host),
        });
      });
      document.addEventListener('cancelable-change', (event) => {
        event.preventDefault();
        seen.push({
          type: event.type,
          cancelable: event.cancelable,
          defaultPrevented: event.defaultPrevented,
          targetIsHost: event.target === host,
        });
      });
      const emitButton = shadow.querySelector<HTMLButtonElement>('#emit')!;
      const cancelButton = shadow.querySelector<HTMLButtonElement>('#cancel')!;
      const output = shadow.querySelector<HTMLOutputElement>('#result')!;
      emitButton.click();
      await tick();
      const afterEmit = output.textContent;
      cancelButton.click();
      await tick();
      const afterCancel = output.textContent;
      host.remove();
      return { seen, afterEmit, afterCancel };
    }, tag);
    expect(pageErrors).toEqual([]);
    expect(result.afterEmit).toBe('true');
    expect(result.afterCancel).toBe('false');
    expect(result.seen).toEqual([
      {
        type: 'seat-change',
        detail: { count: 2 },
        bubbles: true,
        composed: true,
        targetIsHost: true,
        pathIncludesHost: true,
      },
      {
        type: 'cancelable-change',
        cancelable: true,
        defaultPrevented: true,
        targetIsHost: true,
      },
    ]);
  } finally {
    await browser.close();
  }
}, 60_000);
