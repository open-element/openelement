/**
 * B4-17: ref handles, ref callbacks and top-level effects across every direct
 * element factory admitted by `directElementFactory` (shadow/light, dev and
 * production, rowless and scalar-property variants).
 */

import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  compileGeneratedElementCrossModuleIfAdmitted,
  type CompiledGeneratedElement,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleGeneratedIsland, bundleSsrIsland } from './testlib/generated-claim-bundle.ts';

type VariantMode = 'ssr-claim' | 'csr-mount';

interface Variant {
  readonly name: string;
  readonly tag: string;
  readonly root: 'shadow' | 'light';
  readonly factory: string;
  readonly config: string;
  readonly propsParam: boolean;
  readonly envHook: boolean;
  readonly mode: VariantMode;
}

const VARIANTS: readonly Variant[] = [
  {
    name: 'projection',
    tag: 'oe-ref-projection',
    root: 'shadow',
    factory: 'createDirectShadowElementClassWithProjection',
    config: "root: 'shadow'",
    propsParam: false,
    envHook: false,
    mode: 'ssr-claim',
  },
  {
    name: 'shadowClient',
    tag: 'oe-ref-shadow-client',
    root: 'shadow',
    factory: 'createDirectShadowClientLean',
    config: "root: 'shadow'",
    propsParam: false,
    envHook: false,
    mode: 'ssr-claim',
  },
  {
    name: 'shadowLean',
    tag: 'oe-ref-shadow-lean',
    root: 'shadow',
    factory: 'createDirectShadowClientLean',
    config: "root: 'shadow'",
    propsParam: false,
    envHook: true,
    mode: 'ssr-claim',
  },
  {
    name: 'scalarShadow',
    tag: 'oe-ref-scalar-shadow',
    root: 'shadow',
    factory: 'createDirectScalarShadowClient',
    config: "root: 'shadow', properties: { seed: { default: 7 } }",
    propsParam: true,
    envHook: false,
    mode: 'ssr-claim',
  },
  {
    name: 'clientLight',
    tag: 'oe-ref-client-light',
    root: 'light',
    factory: 'createDirectLightElementClass',
    config: "root: 'light', ssr: false",
    propsParam: false,
    envHook: false,
    mode: 'csr-mount',
  },
  {
    name: 'scalarLight',
    tag: 'oe-ref-scalar-light',
    root: 'light',
    factory: 'createDirectScalarLightElementClass',
    config: "root: 'light', properties: { seed: { default: 7 } }",
    propsParam: true,
    envHook: false,
    mode: 'ssr-claim',
  },
];

function variantSource(variant: Variant): string {
  const imports = ['effect', 'ref', 'signal', ...(variant.envHook ? ['onConnect'] : [])];
  const parameter = variant.propsParam ? '(props: { seed: number })' : '()';
  const seed = variant.propsParam ? '{props.seed}' : '';
  const envHook = variant.envHook
    ? `
  onConnect((env) => {
    globalThis.__envHost = env.host;
    return () => {
      globalThis.__envCleanup = (globalThis.__envCleanup ?? 0) + 1;
    };
  });`
    : '';
  return `
import { ${imports.join(', ')} } from '@openelement/element';
export const openElement = ({ ${variant.config} });
export default function Card${parameter} {
  const input = ref<HTMLInputElement>();
  const callback = ref<HTMLInputElement>((element) => {
    globalThis.__journal.push(element === null ? 'cb:null' : 'cb:attach');
    return () => {
      globalThis.__journal.push('cb:cleanup');
    };
  });
  const count = signal(0);${envHook}
  effect(() => {
    globalThis.__log.push('effect:' + count.value);
    return () => {
      globalThis.__log.push('cleanup:' + count.value);
    };
  });
  return (
    <section>
      <input id="field" ref={input} />
      <input id="callback" ref={callback} />
      <button
        id="increment"
        type="button"
        onClick={() => {
          count.value += 1;
          globalThis.__log.push('click:' + (input.current?.id ?? 'null'));
          globalThis.__handle = input;
        }}
      >{count.value}${seed}</button>
      <output id="out">{count.value}</output>
    </section>
  );
}
`;
}

interface Fixture {
  readonly variant: Variant;
  readonly ssr: string | null;
  readonly client: string;
}

let browser: Browser;
const fixtures: Fixture[] = [];

function bundleSsrFixture(variant: Variant, compiled: CompiledGeneratedElement) {
  const name = `__oeSsr_${variant.name}`;
  if (variant.root === 'shadow') return bundleSsrIsland(compiled, name);
  return bundleGeneratedIsland(compiled, name, 'iife', [
    "export { Card__ssr as lightSsr } from './island.js';",
  ]);
}

beforeAll(async () => {
  for (const variant of VARIANTS) {
    const file = `app/components/${variant.name}.tsx`;
    const site = { tag: variant.tag, root: variant.root };
    const client = compileGeneratedElementCrossModuleIfAdmitted(variantSource(variant), file, {
      site,
      componentModules: null,
      clientBundle: variant.name !== 'projection',
    });
    expect(client, variant.name).not.toBeNull();
    expect(client!.code, variant.name).toContain(`${variant.factory} as __oe_createElementClass`);
    expect(client!.code, variant.name).not.toContain('createGeneratedElementClassWithFeatures');
    expect(client!.code, variant.name).not.toContain(
      'createGeneratedLightElementClassWithFeatures',
    );
    const clientBundle = await bundleGeneratedIsland(client!, `__oeClient_${variant.name}`);
    let ssr: string | null = null;
    if (variant.mode === 'ssr-claim') {
      const ssrCompiled = compileGeneratedElementCrossModuleIfAdmitted(
        variantSource(variant),
        file,
        { site, componentModules: null },
      );
      expect(ssrCompiled, variant.name).not.toBeNull();
      ssr = await bundleSsrFixture(variant, ssrCompiled!);
    }
    fixtures.push({ variant, ssr, client: clientBundle });
  }
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
});

test.each(VARIANTS)('$name ($factory) keeps ref + effect semantics', async (variant) => {
  const fixture = fixtures.find((item) => item.variant.name === variant.name)!;
  await using page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (fixture.ssr !== null) await page.addScriptTag({ content: fixture.ssr });
  await page.addScriptTag({ content: fixture.client });
  const result = await page.evaluate(
    ({ tag, name, root, mode }) => {
      const win = window as unknown as Record<string, unknown>;
      const clientMod = win[`__oeClient_${name}`] as {
        Element: CustomElementConstructor;
      };
      const ssrMod = win[`__oeSsr_${name}`] as
        | {
            ssrHost?: (props: unknown) => string;
            lightSsr?: (props: unknown) => string;
          }
        | undefined;
      const log: string[] = [];
      const journal: string[] = [];
      win.__log = log;
      win.__journal = journal;
      win.__envCleanup = 0;
      win.__handle = null;
      let afterSsr: Record<string, unknown>;
      let host: HTMLElement;
      let scope: ParentNode;
      let serverInput: HTMLInputElement | null = null;
      if (mode === 'ssr-claim') {
        if (root === 'light') {
          const html = ssrMod!.lightSsr!({ seed: 7 });
          host = document.createElement(tag);
          host.setHTMLUnsafe(html);
          const frame = document.createElement('div');
          frame.append(host);
          scope = host;
          serverInput = host.querySelector<HTMLInputElement>('#field');
          afterSsr = {
            log: [...log],
            journal: [...journal],
            envCleanup: win.__envCleanup,
          };
          customElements.define(tag, clientMod.Element);
          document.body.append(frame);
        } else {
          const html = ssrMod!.ssrHost!({ seed: 7 });
          const frame = document.createElement('div');
          frame.setHTMLUnsafe(html);
          host = frame.firstElementChild as HTMLElement;
          scope = host.shadowRoot!;
          serverInput = scope.querySelector<HTMLInputElement>('#field');
          afterSsr = {
            log: [...log],
            journal: [...journal],
            envCleanup: win.__envCleanup,
          };
          customElements.define(tag, clientMod.Element);
          document.body.append(frame);
        }
      } else {
        host = document.createElement(tag);
        customElements.define(tag, clientMod.Element);
        document.body.append(host);
        scope = host.shadowRoot ?? host;
        afterSsr = { skipped: true };
      }
      const input = scope.querySelector<HTMLInputElement>('#field')!;
      const callback = scope.querySelector<HTMLInputElement>('#callback')!;
      const increment = scope.querySelector<HTMLButtonElement>('#increment')!;
      const out = scope.querySelector<HTMLOutputElement>('#out')!;
      const mounted = {
        log: [...log],
        journal: [...journal],
        sameInput: mode === 'csr-mount' || input === serverInput,
        sameCallback: callback === scope.querySelector('#callback'),
        out: out.textContent,
      };
      increment.click();
      const handle = win.__handle as { current: HTMLElement | null } | null;
      const afterClick = {
        log: [...log],
        out: out.textContent,
        handleCurrent: handle !== null && handle.current === input,
      };
      host.remove();
      const disconnectedHandle = win.__handle as { current: HTMLElement | null } | null;
      const afterDisconnect = {
        log: [...log],
        journal: [...journal],
        envCleanup: win.__envCleanup,
        handleCurrentIsNull: disconnectedHandle !== null && disconnectedHandle.current === null,
      };
      document.body.append(host);
      const afterReconnect = {
        log: [...log],
        journal: [...journal],
        sameInput: input === scope.querySelector('#field'),
        sameOut: out === scope.querySelector('#out'),
      };
      increment.click();
      const reconnectedHandle = win.__handle as { current: HTMLElement | null } | null;
      const afterReconnectClick = {
        log: [...log],
        out: out.textContent,
        handleCurrent: reconnectedHandle !== null && reconnectedHandle.current === input,
      };
      host.remove();
      return {
        afterSsr,
        mounted,
        afterClick,
        afterDisconnect,
        afterReconnect,
        afterReconnectClick,
        final: {
          log: [...log],
          journal: [...journal],
          envCleanup: win.__envCleanup,
        },
      };
    },
    { tag: variant.tag, name: variant.name, root: variant.root, mode: variant.mode },
  );
  expect(errors, variant.name).toEqual([]);
  if (variant.mode === 'ssr-claim') {
    expect(result.afterSsr, variant.name).toEqual({
      log: [],
      journal: [],
      envCleanup: 0,
    });
  }
  expect(result.mounted, variant.name).toEqual({
    log: ['effect:0'],
    journal: ['cb:attach'],
    sameInput: true,
    sameCallback: true,
    out: '0',
  });
  expect(result.afterClick.log, variant.name).toEqual([
    'effect:0',
    'cleanup:1',
    'effect:1',
    'click:field',
  ]);
  expect(result.afterClick.out, variant.name).toBe('1');
  expect(result.afterClick.handleCurrent, variant.name).toBe(true);
  expect(result.afterDisconnect.journal, variant.name).toEqual([
    'cb:attach',
    'cb:cleanup',
    'cb:null',
  ]);
  expect(result.afterDisconnect.log, variant.name).toEqual([
    'effect:0',
    'cleanup:1',
    'effect:1',
    'click:field',
    'cleanup:1',
  ]);
  expect(result.afterDisconnect.envCleanup, variant.name).toBe(variant.envHook ? 1 : 0);
  expect(result.afterDisconnect.handleCurrentIsNull, variant.name).toBe(true);
  expect(result.afterReconnect.log, variant.name).toEqual([
    'effect:0',
    'cleanup:1',
    'effect:1',
    'click:field',
    'cleanup:1',
    'effect:1',
  ]);
  expect(result.afterReconnect.journal, variant.name).toEqual([
    'cb:attach',
    'cb:cleanup',
    'cb:null',
    'cb:attach',
  ]);
  expect(result.afterReconnect.sameInput, variant.name).toBe(true);
  expect(result.afterReconnect.sameOut, variant.name).toBe(true);
  expect(result.afterReconnectClick.out, variant.name).toBe('2');
  expect(result.afterReconnectClick.handleCurrent, variant.name).toBe(true);
  expect(result.final.journal, variant.name).toEqual([
    'cb:attach',
    'cb:cleanup',
    'cb:null',
    'cb:attach',
    'cb:cleanup',
    'cb:null',
  ]);
  expect(result.final.envCleanup, variant.name).toBe(variant.envHook ? 2 : 0);
});
