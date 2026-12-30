import { beforeAll, expect, test } from 'vitest';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleGeneratedIsland, bundleSsrIsland } from './testlib/generated-claim-bundle.ts';
import { useGeneratedElementBrowser } from './testlib/generated-element-browser.ts';

const withPage = useGeneratedElementBrowser();

const TOP_DYNAMIC = `
import { signal } from '@openelement/element';
export const openElement = ({ tag: 'oe-audit-top-dynamic', root: 'shadow' });
export default function TopDynamic() {
  const count = signal(0);
  return <><button id="inc" type="button" onClick={() => { count.value += 1; }}>inc</button>:{count.value}</>;
}
`;

const TOP_CONDITION = `
import { signal } from '@openelement/element';
export const openElement = ({ tag: 'oe-audit-top-condition', root: 'shadow' });
export default function TopCondition() {
  const show = signal(true);
  return <><h1>A</h1><button id="toggle" type="button" onClick={() => { show.value = !show.value; }}>toggle</button>{show.value ? <p id="when">B</p> : <span id="else">C</span>}</>;
}
`;

const COMPOSED = `
import { signal } from '@openelement/element';
export const openElement = ({ tag: 'oe-audit-composed', root: 'shadow' });
function Child(props: { count: number }) {
  return <span class="child">child {props.count}</span>;
}
function Label() {
  return <em class="label">ok</em>;
}
export default function Composed() {
  const count = signal(0);
  return (
    <section>
      <button id="inc" type="button" onClick={() => { count.value += 1; }}>inc</button>
      <p id="value">{count.value}</p>
      {count.value > 0 ? <Child count={count.value} /> : <Label />}
    </section>
  );
}
`;

const EMIT_CHILD = `
import { emit, signal } from '@openelement/element';
export const openElement = ({ tag: 'oe-audit-emit-child', root: 'shadow' });
function Child(props: { id: number }) {
  return <button class="pick" type="button" data-id={props.id} onClick={() => emit('picked', { id: props.id })}>pick {props.id}</button>;
}
export default function EmitChild() {
  const show = signal(true);
  const items = signal([1, 2]);
  return (
    <section>
      <button id="toggle" type="button" onClick={() => { show.value = !show.value; }}>toggle</button>
      <ul>{items.value.map((id) => <li key={id}><Child id={id} /></li>)}</ul>
      {show.value ? <div id="cond"><Child id={99} /></div> : null}
    </section>
  );
}
`;

const EMIT_DEPTH = `
import { emit } from '@openelement/element';
export const openElement = ({ tag: 'oe-audit-emit-depth', root: 'shadow' });
function Leaf(props: { tag: string }) {
  return <button class="leaf" type="button" onClick={() => emit('leaf', props.tag)}>leaf</button>;
}
function Middle(props: { tag: string }) {
  return <div class="middle"><Leaf tag={props.tag} /></div>;
}
export default function Root() {
  return <section><Middle tag="deep" /></section>;
}
`;

const SVG_LINK = `
import { signal } from '@openelement/element';
export const openElement = ({ tag: 'oe-audit-svg-link', root: 'shadow' });
export default function SvgLink() {
  const active = signal(true);
  return <svg viewBox="0 0 10 10" onClick={() => { active.value = !active.value; }}>
    {active.value ? <a id="link" href="#x"><circle r="2" /></a> : <line id="line" />}
  </svg>;
}
`;

function buildClient(source: string, tag: string, name: string): Promise<string> {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(
    source,
    `app/components/${name}.tsx`,
    {
      site: { tag, root: 'shadow' },
      componentModules: null,
      clientBundle: true,
    },
  );
  if (compiled === null) throw new Error(`failed to compile ${name}`);
  return bundleGeneratedIsland(compiled, name);
}

function buildSsr(source: string, tag: string, name: string): Promise<string> {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(
    source,
    `app/components/${name}.tsx`,
    {
      site: { tag, root: 'shadow' },
      componentModules: null,
    },
  );
  if (compiled === null || compiled.ssrHostExport === null)
    throw new Error(`failed to compile SSR ${name}`);
  return bundleSsrIsland(compiled, name);
}

const fixtures: Record<string, string> = {};

beforeAll(async () => {
  const [topDynamic, topCondition, composedClient, composedSsr, emitChild, emitDepth, svgLink] =
    await Promise.all([
      buildClient(TOP_DYNAMIC, 'oe-audit-top-dynamic', '__oeAuditTopDynamic'),
      buildClient(TOP_CONDITION, 'oe-audit-top-condition', '__oeAuditTopCondition'),
      buildClient(COMPOSED, 'oe-audit-composed', '__oeAuditComposedClient'),
      buildSsr(COMPOSED, 'oe-audit-composed', '__oeAuditComposedSsr'),
      buildClient(EMIT_CHILD, 'oe-audit-emit-child', '__oeAuditEmitChild'),
      buildClient(EMIT_DEPTH, 'oe-audit-emit-depth', '__oeAuditEmitDepth'),
      buildClient(SVG_LINK, 'oe-audit-svg-link', '__oeAuditSvgLink'),
    ]);
  fixtures.topDynamic = topDynamic;
  fixtures.topCondition = topCondition;
  fixtures.composedClient = composedClient;
  fixtures.composedSsr = composedSsr;
  fixtures.emitChild = emitChild;
  fixtures.emitDepth = emitDepth;
  fixtures.svgLink = svgLink;
});

test('clientBundle top-level dynamic text mounts its nodes and stays reactive', async () => {
  const { result, pageErrors } = await withPage(fixtures.topDynamic!, (page) =>
    page.evaluate(async (tag) => {
      const mod = (window as unknown as Record<string, { Element: CustomElementConstructor }>)[
        '__oeAuditTopDynamic'
      ]!;
      const host = document.createElement(tag);
      document.body.append(host);
      customElements.define(tag, mod.Element);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const shadow = host.shadowRoot!;
      const initial = shadow.textContent;
      shadow.querySelector('button')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { initial, after: shadow.textContent };
    }, 'oe-audit-top-dynamic'),
  );
  expect(pageErrors).toEqual([]);
  expect(result).toEqual({ initial: 'inc:0', after: 'inc:1' });
});

test('clientBundle top-level condition mounts its initial branch and toggles', async () => {
  const { result, pageErrors } = await withPage(fixtures.topCondition!, (page) =>
    page.evaluate(async (tag) => {
      const mod = (window as unknown as Record<string, { Element: CustomElementConstructor }>)[
        '__oeAuditTopCondition'
      ]!;
      const host = document.createElement(tag);
      document.body.append(host);
      customElements.define(tag, mod.Element);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const shadow = host.shadowRoot!;
      const initial = {
        when: shadow.querySelector('#when')?.textContent ?? null,
        alternate: shadow.querySelector('#else')?.textContent ?? null,
      };
      shadow.querySelector('button')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const toggledOff = {
        when: shadow.querySelector('#when')?.textContent ?? null,
        alternate: shadow.querySelector('#else')?.textContent ?? null,
      };
      shadow.querySelector('button')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const toggledOn = {
        when: shadow.querySelector('#when')?.textContent ?? null,
        alternate: shadow.querySelector('#else')?.textContent ?? null,
      };
      return { initial, toggledOff, toggledOn };
    }, 'oe-audit-top-condition'),
  );
  expect(pageErrors).toEqual([]);
  expect(result).toEqual({
    initial: { when: 'B', alternate: null },
    toggledOff: { when: null, alternate: 'C' },
    toggledOn: { when: 'B', alternate: null },
  });
});

test('clientBundle composed multi-component module hydrates, retains nodes and updates', async () => {
  const { result, pageErrors } = await withPage(
    `${fixtures.composedSsr!}\n${fixtures.composedClient!}`,
    (page) =>
      page.evaluate(async (tag) => {
        const modules = window as unknown as Record<
          string,
          { Element: CustomElementConstructor; ssrHost: (props: object) => string }
        >;
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(modules.__oeAuditComposedSsr!.ssrHost({}));
        document.body.append(frame);
        const host = frame.firstElementChild as HTMLElement;
        const shadow = host.shadowRoot!;
        const button = shadow.querySelector('#inc')!;
        const value = shadow.querySelector('#value')!;
        const label = shadow.querySelector('.label')!;
        customElements.define(tag, modules.__oeAuditComposedClient!.Element);
        await new Promise((resolve) => setTimeout(resolve, 0));
        const initial = {
          retainedButton: shadow.querySelector('#inc') === button,
          retainedValue: shadow.querySelector('#value') === value,
          retainedLabel: shadow.querySelector('.label') === label,
          text: `${value.textContent}|${label.textContent}`,
        };
        button.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        const afterFirst = {
          value: shadow.querySelector('#value')?.textContent ?? null,
          child: shadow.querySelector('.child')?.textContent ?? null,
        };
        button.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
        const afterSecond = {
          value: shadow.querySelector('#value')?.textContent ?? null,
          child: shadow.querySelector('.child')?.textContent ?? null,
        };
        return { initial, afterFirst, afterSecond };
      }, 'oe-audit-composed'),
  );
  expect(pageErrors).toEqual([]);
  expect(result).toEqual({
    initial: { retainedButton: true, retainedValue: true, retainedLabel: true, text: '0|ok' },
    afterFirst: { value: '1', child: 'child 1' },
    afterSecond: { value: '2', child: 'child 2' },
  });
});

test('clientBundle emit works inside list and condition child components', async () => {
  const { result, pageErrors } = await withPage(fixtures.emitChild!, (page) =>
    page.evaluate(async (tag) => {
      const mod = (window as unknown as Record<string, { Element: CustomElementConstructor }>)[
        '__oeAuditEmitChild'
      ]!;
      const host = document.createElement(tag);
      document.body.append(host);
      customElements.define(tag, mod.Element);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const events: unknown[] = [];
      host.addEventListener('picked', (event) => {
        events.push((event as CustomEvent<{ id: number }>).detail.id);
      });
      const shadow = host.shadowRoot!;
      for (const button of shadow.querySelectorAll<HTMLButtonElement>('.pick')) button.click();
      return { events, picks: [...shadow.querySelectorAll('.pick')].map((b) => b.textContent) };
    }, 'oe-audit-emit-child'),
  );
  expect(pageErrors).toEqual([]);
  expect(result).toEqual({ events: [1, 2, 99], picks: ['pick 1', 'pick 2', 'pick 99'] });
});

test('clientBundle emit works in a depth-2 Root -> Middle -> Leaf tree', async () => {
  const { result, pageErrors } = await withPage(fixtures.emitDepth!, (page) =>
    page.evaluate(async (tag) => {
      const mod = (window as unknown as Record<string, { Element: CustomElementConstructor }>)[
        '__oeAuditEmitDepth'
      ]!;
      const host = document.createElement(tag);
      document.body.append(host);
      customElements.define(tag, mod.Element);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const events: unknown[] = [];
      host.addEventListener('leaf', (event) => {
        events.push((event as CustomEvent<string>).detail);
      });
      host.shadowRoot!.querySelector<HTMLButtonElement>('.leaf')!.click();
      return events;
    }, 'oe-audit-emit-depth'),
  );
  expect(pageErrors).toEqual([]);
  expect(result).toEqual(['deep']);
});

test('clientBundle conditional <a> inside <svg> stays in the SVG namespace across toggles', async () => {
  const { result, pageErrors } = await withPage(fixtures.svgLink!, (page) =>
    page.evaluate(async (tag) => {
      const mod = (window as unknown as Record<string, { Element: CustomElementConstructor }>)[
        '__oeAuditSvgLink'
      ]!;
      const host = document.createElement(tag);
      document.body.append(host);
      customElements.define(tag, mod.Element);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const shadow = host.shadowRoot!;
      const svg = shadow.querySelector('svg')!;
      const read = () => {
        const link = shadow.querySelector('#link');
        const line = shadow.querySelector('#line');
        return {
          link: link?.namespaceURI ?? null,
          circle: link?.querySelector('circle')?.namespaceURI ?? null,
          line: line?.namespaceURI ?? null,
        };
      };
      const initial = read();
      svg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      const toggled = read();
      svg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      const back = read();
      return { initial, toggled, back };
    }, 'oe-audit-svg-link'),
  );
  expect(pageErrors).toEqual([]);
  const svgNs = 'http://www.w3.org/2000/svg';
  expect(result).toEqual({
    initial: { link: svgNs, circle: svgNs, line: null },
    toggled: { link: null, circle: null, line: svgNs },
    back: { link: svgNs, circle: svgNs, line: null },
  });
});
