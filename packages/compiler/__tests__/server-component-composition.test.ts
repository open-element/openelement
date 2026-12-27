/**
 * Compile both producer and caller, then exercise the generated HTML.
 * Light roots substitute named projections, shadow roots preserve authored
 * children for native slotting, and host attributes use the shared coercions.
 */

import { join } from 'node:path';
import { beforeAll, describe, expect, test, afterAll } from 'vitest';
import { compileServerComponentModule } from '../src/internal/compiler/semantic-core/server-component.ts';
import { typeCheckEmittedModule } from '../src/compiler.ts';
import { renderToString } from '@openelement/element';
import {
  FILE,
  generatedHost,
  importEmitted,
  islandSource,
  setupSuite,
  teardownSuite,
  withClaimRange,
  withRegistry,
} from './server-component-composition-testlib.ts';
import type { GeneratedHost } from './server-component-composition-testlib.ts';

beforeAll(setupSuite);
afterAll(teardownSuite);

describe('A1 — the compiled children channel', () => {
  /** Compile one page component and execute it against a stub registry. */
  async function renderOf(
    source: string,
    props: Props,
    registry: ReadonlyMap<string, GeneratedHost>,
    options: ServerComponentCompileOptions,
    name = 'Panel',
  ): Promise<string> {
    const result = compileServerComponentModule(source, FILE, options);
    if (result === null)
      throw new Error('the module compiled to nothing; a component was expected');
    const mod = await importEmitted(result.code, FILE);
    const component = mod[name];
    if (typeof component !== 'function') {
      throw new Error(`the generated module did not export the component ${name}`);
    }
    return withRegistry(registry, () => component(props));
  }

  test('conditional JSX preserves escaped text, projected children and lazy empty branches', async () => {
    const source = `
      export function Panel(props: { claim: boolean; label: string; children: string }) {
        return <main>{props.claim ? <form><b>{props.label}</b>{props.children}</form> : null}{props.claim ? null : <p>Closed</p>}</main>;
      }
    `;
    const props = { claim: true, label: '<&>', children: '<em>child</em>' };
    expect(await renderOf(source, props, new Map(), {})).toBe(
      '<main><form><b>&lt;&amp;&gt;</b><em>child</em></form></main>',
    );
    const hidden = {
      ...props,
      claim: false,
      get label(): string {
        throw new Error('inactive branch');
      },
    };
    expect(await renderOf(source, hidden, new Map(), {})).toBe('<main><p>Closed</p></main>');
  });

  test('row conditions evaluate only the selected JSX and escape its fields', async () => {
    const source = `
      export function Panel(数据: { items: Array<{id: string; href?: string; title: string; hidden: boolean}> }) {
        return <ul>{数据.items.map(l => <li key={l.id}>{l.href ? <a href={l.href}>{l.title}</a> : l.hidden ? null : <span>{l.title}</span>}</li>)}</ul>;
      }
    `;
    const items = [
      {
        id: 'a',
        href: '/?a&b',
        title: '<&>',
        get hidden(): boolean {
          throw new Error('unused test');
        },
      },
      { id: 'b', hidden: false, title: 'plain' },
      {
        id: 'c',
        hidden: true,
        get title(): string {
          throw new Error('unused title');
        },
      },
    ];
    expect(await renderOf(source, { items }, new Map(), {})).toBe(
      '<ul><li><a href="/?a&amp;b">&lt;&amp;&gt;</a></li><li><span>plain</span></li><li></li></ul>',
    );
  });

  test('Unicode props identifiers work in static and dynamic server output', async () => {
    const source = `
      export function Panel(数据: { title: string }) { return <p>Hi</p>; }
      export const Card = (数据: { title: string }) => <p title={数据.title}>{数据.title}</p>;
    `;
    const props = { title: '<&>' };
    expect(await renderOf(source, props, new Map(), {})).toBe('<p>Hi</p>');
    expect(await renderOf(source, props, new Map(), {}, 'Card')).toBe(
      '<p title="&lt;&amp;&gt;">&lt;&amp;&gt;</p>',
    );
  });

  test('each server component reads its own authored props identifier', async () => {
    const source = `
      export const Badge = (row: { text: string }) => <b title={row.text}>{row.text}</b>;
      export function Panel(p: { show: boolean; title: string }) {
        return <form title={p.title}>{p.show ? <span>{p.title}</span> : null}</form>;
      }
    `;
    expect(await renderOf(source, { text: '<&>' }, new Map(), {}, 'Badge')).toBe(
      '<b title="&lt;&amp;&gt;">&lt;&amp;&gt;</b>',
    );
    expect(await renderOf(source, { show: true, title: '<&>' }, new Map(), {})).toBe(
      '<form title="&lt;&amp;&gt;"><span>&lt;&amp;&gt;</span></form>',
    );
  });

  /** The coded render-boundary rejection a compiled function raised. */
  async function renderErrorOf(
    source: string,
    props: Props,
    registry: ReadonlyMap<string, GeneratedHost>,
    options: ServerComponentCompileOptions,
  ): Promise<{ code: string; message: string }> {
    try {
      await renderOf(source, props, registry, options);
    } catch (error) {
      // Duck-typed on purpose: the temp module loads the element package
      // through the NATIVE resolver while the test file loads it through
      // vite-node — two module instances, so `instanceof` cannot cross.
      const candidate = error as { name?: string; code?: string; message?: string };
      if (typeof candidate?.code === 'string') {
        return { code: candidate.code, message: candidate.message ?? '' };
      }
      throw error;
    }
    throw new Error('the compiled component rendered; a coded rejection was expected');
  }

  /**
   * The hosts, in the lane that can still render them.
   *
   * The shape is the SAME template the retired `testProgram` fixtures declared:
   * a named slot inside a header, then a named slot and a default slot — every
   * slot carrying its fallback text, so an unprojected slot is visible in the
   * bytes. `root` is the fixture's variable: `light` consumes children through
   * projections into these `<slot>` elements, `shadow` distributes them natively
   * after the DSD template.
   */
  let registry: ReadonlyMap<string, GeneratedHost>;

  beforeAll(async () => {
    const shellTemplate = `
      <header><slot name="title">FB-title</slot></header>
      <slot name="rows">FB-rows</slot>
      <slot>FB-default</slot>`;
    registry = new Map<string, GeneratedHost>([
      [
        'oe-shell',
        await generatedHost(islandSource('oe-shell', 'light', shellTemplate), 'oe-shell'),
      ],
      [
        'oe-shell-shadow',
        await generatedHost(
          islandSource('oe-shell-shadow', 'shadow', shellTemplate),
          'oe-shell-shadow',
        ),
      ],
      [
        'oe-numbered',
        await generatedHost(
          islandSource(
            'oe-numbered',
            'light',
            `
      <slot name="0">FB-zero</slot>
      <slot>FB-default</slot>`,
          ),
          'oe-numbered',
        ),
      ],
      [
        'oe-named-only',
        await generatedHost(
          islandSource(
            'oe-named-only',
            'light',
            `
      <slot name="rows">FB-rows</slot>`,
          ),
          'oe-named-only',
        ),
      ],
    ]);
  });

  test('static children project into their named slot and the default slot, in authored order', async () => {
    const html = await renderOf(
      `
      export function Panel() {
        return (
          <oe-shell>
            <h2 slot="title">Title</h2>
            <p>body</p>
          </oe-shell>
        );
      }
      `,
      {},
      registry,
      { compiledTags: ['oe-shell'] },
    );
    expect(html).toBe(
      '<oe-shell data-oe-light data-oe-light-projected>' +
        withClaimRange(
          0,
          '<header><slot name="title"><h2 slot="title">Title</h2></slot></header>',
        ) +
        withClaimRange(1, '<slot name="rows">FB-rows</slot>') +
        withClaimRange(2, '<slot><p>body</p></slot>') +
        '</oe-shell>',
    );
  });

  test('an each Block is one default-slot group: authored order kept, inner slot attributes emitted', async () => {
    // The shared walk attributes a Block node to the default slot (the class
    // lane's `serializeNode` returned slotName '' for every part node), so the
    // named slot keeps its fallback while the rows ride the default slot in
    // authored order — the `<li slot="rows">` attributes stay on the elements,
    // where a shadow root's native distribution reads them.
    const html = await renderOf(
      `
      export function Panel(props: { items: Array<{ id: string; label: string }>; flag: boolean }) {
        return (
          <oe-shell>
            <h2 slot="title">Title</h2>
            {props.items.map((item) => <li key={item.id} slot="rows">{item.label}</li>)}
            {props.flag ? <p slot="foot">on</p> : <p slot="foot">off</p>}
            <span>body</span>
          </oe-shell>
        );
      }
      `,
      {
        items: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        flag: true,
      },
      registry,
      { compiledTags: ['oe-shell'] },
    );
    expect(html).toBe(
      '<oe-shell data-oe-light data-oe-light-projected>' +
        withClaimRange(
          0,
          '<header><slot name="title"><h2 slot="title">Title</h2></slot></header>',
        ) +
        withClaimRange(1, '<slot name="rows">FB-rows</slot>') +
        withClaimRange(
          2,
          '<slot>' +
            '<li slot="rows">A</li><li slot="rows">B</li>' +
            '<p slot="foot">on</p>' +
            '<span>body</span>' +
            '</slot>',
        ) +
        '</oe-shell>',
    );
  });

  test('a conditional Block takes its branch and keeps authored order', async () => {
    const source = `
      export function Panel(props: { items: Array<{ id: string; label: string }>; flag: boolean }) {
        return (
          <oe-shell>
            <h2 slot="title">Title</h2>
            {props.items.map((item) => <li key={item.id} slot="rows">{item.label}</li>)}
            {props.flag ? <p slot="foot">on</p> : <p slot="foot">off</p>}
            <span>body</span>
          </oe-shell>
        );
      }
    `;
    const html = await renderOf(source, { items: [], flag: false }, registry, {
      compiledTags: ['oe-shell'],
    });
    expect(html).toBe(
      '<oe-shell data-oe-light data-oe-light-projected>' +
        withClaimRange(
          0,
          '<header><slot name="title"><h2 slot="title">Title</h2></slot></header>',
        ) +
        withClaimRange(1, '<slot name="rows">FB-rows</slot>') +
        withClaimRange(2, '<slot><p slot="foot">off</p><span>body</span></slot>') +
        '</oe-shell>',
    );
  });

  test.each(['light', 'shadow', 'closed'] as const)(
    'a %s host seeds property-only values without writing host attributes for them',
    async (root) => {
      const tag = 'oe-property-seed';
      const host = await generatedHost(
        `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${tag}',
  root: '${root}',
  properties: {
    details: { attribute: false, default: { name: '' } },
    onFoo: { attribute: false, default: '' },
    label: { attribute: 'data-label', default: '' },
  },
});
export default function Host(props: { details: { name: string }; onFoo: string; label: string }) {
  return <section><strong>{props.details.name}</strong><span>{props.onFoo}</span><slot /></section>;
}`,
        tag,
      );
      const entries = new Map([[tag, host]]);
      const details = Object.assign(Object.create(null), { name: 'A & B' });
      const html = await renderOf(
        `export function Panel(props: { details: { name: string } }) {
  return <oe-property-seed details={props.details} label="title" class="frame"><em>body</em></oe-property-seed>;
}`,
        { details },
        entries,
        { compiledTags: [tag] },
      );
      expect(html).toContain('A &amp; B');
      expect(html).toContain('<em>body</em>');
      expect(html).toContain('class="frame"');
      expect(html).toContain('data-label="title"');
      expect(html).toContain('data-oe-prop-seed="{&quot;details&quot;:{&quot;name&quot;:');
      expect(html).not.toMatch(/<oe-property-seed[^>]* details=/u);

      const rows = await renderOf(
        `export function Panel(p: { rows: Array<{id: number; compiled: boolean; details: { name: string }; title: string}> }) {
          return <ul>{p.rows.map(r => <li key={r.id}>{r.compiled ? <oe-property-seed details={r.details}/> : <foreign-card title={r.title}/>}</li>)}</ul>;
        }`,
        {
          rows: [
            { id: 1, compiled: true, details },
            {
              id: 2,
              compiled: false,
              title: '<&>',
              get details(): never {
                throw new Error('inactive host');
              },
            },
          ],
        },
        entries,
        { compiledTags: [tag] },
      );
      expect(rows).toContain('A &amp; B');
      expect(rows).toContain('data-oe-prop-seed=');
      expect(rows).not.toMatch(/<oe-property-seed[^>]* details=/u);
      expect(rows).toContain('<foreign-card title="&lt;&amp;&gt;"></foreign-card>');

      const { __ssr } = (await importEmitted(
        "export { __ssr } from '@openelement/element/internal/server';",
        FILE,
      )) as typeof import('@openelement/element/internal/server');
      withRegistry(entries, () => {
        const declared = __ssr(tag, { onFoo: 'rendered' });
        expect(declared).toContain('rendered');
        expect(declared).toContain('data-oe-prop-seed="{&quot;onFoo&quot;:&quot;rendered&quot;}"');
        expect(declared).not.toMatch(/<oe-property-seed[^>]* onFoo=/u);
        expect(() => __ssr(tag, { onUnknown: 'refused' })).toThrow(/unsafe attribute name/);
        const explicitAttributes = { props: {}, hostAttrs: [['onFoo', 'refused']] as const };
        expect(() => renderToString(tag, explicitAttributes)).toThrow(/unsafe attribute name/);
      });
    },
  );

  test('a shadow-root host receives the Block children as light DOM after its DSD template', async () => {
    // Native slot distribution does the routing: the children keep their own
    // `slot` attributes and the authored order.
    const html = await renderOf(
      `
      export function Panel(props: { items: Array<{ id: string; label: string }>; flag: boolean }) {
        return (
          <oe-shell-shadow>
            <h2 slot="title">Title</h2>
            {props.items.map((item) => <li key={item.id} slot="rows">{item.label}</li>)}
            {props.flag ? <p slot="foot">on</p> : <p slot="foot">off</p>}
            <span>body</span>
          </oe-shell-shadow>
        );
      }
      `,
      {
        items: [
          { id: 'a', label: 'A' },
          { id: 'b', label: 'B' },
        ],
        flag: true,
      },
      registry,
      { compiledTags: ['oe-shell-shadow'] },
    );
    expect(html).toBe(
      '<oe-shell-shadow>' +
        '<template shadowrootmode="open">' +
        withClaimRange(0, '<header><slot name="title">FB-title</slot></header>') +
        withClaimRange(1, '<slot name="rows">FB-rows</slot>') +
        withClaimRange(2, '<slot>FB-default</slot>') +
        '</template>' +
        '<h2 slot="title">Title</h2>' +
        '<li slot="rows">A</li><li slot="rows">B</li>' +
        '<p slot="foot">on</p>' +
        '<span>body</span>' +
        '</oe-shell-shadow>',
    );
  });

  test('a dynamic slot value names its slot (string), exactly like the class lane', async () => {
    const html = await renderOf(
      `
      export function Panel(props: { slotName: string }) {
        return <oe-shell><span slot={props.slotName}>x</span></oe-shell>;
      }
      `,
      { slotName: 'rows' },
      registry,
      { compiledTags: ['oe-shell'] },
    );
    expect(html).toBe(
      '<oe-shell data-oe-light data-oe-light-projected>' +
        withClaimRange(0, '<header><slot name="title">FB-title</slot></header>') +
        withClaimRange(1, '<slot name="rows"><span slot="rows">x</span></slot>') +
        withClaimRange(2, '<slot>FB-default</slot>') +
        '</oe-shell>',
    );
  });

  test('undefined and null dynamic slot values fall back to the default slot (class-lane parity)', async () => {
    // The class lane's `slotNameOf` ran the value through the canonical
    // `attributeValueOf` (null/undefined → no attribute → the default slot);
    // the compiled children channel must key the group the same way, or a
    // light-root host throws `projectedChildren … missing slot` where the
    // class lane renders.
    const source = `
      export function Panel(props: { slotName?: string | null }) {
        return <oe-shell><span slot={props.slotName}>x</span></oe-shell>;
      }
    `;
    const expected =
      '<oe-shell data-oe-light data-oe-light-projected>' +
      withClaimRange(0, '<header><slot name="title">FB-title</slot></header>') +
      withClaimRange(1, '<slot name="rows">FB-rows</slot>') +
      withClaimRange(2, '<slot><span>x</span></slot>') +
      '</oe-shell>';
    expect(
      await renderOf(source, { slotName: undefined }, registry, {
        compiledTags: ['oe-shell'],
      }),
    ).toBe(expected);
    expect(
      await renderOf(source, { slotName: null }, registry, {
        compiledTags: ['oe-shell'],
      }),
    ).toBe(expected);
  });

  test('a numeric dynamic slot value uses its attribute text (class-lane parity)', async () => {
    const html = await renderOf(
      `
      export function Panel(props: { index: number }) {
        return <oe-numbered><span slot={props.index}>x</span></oe-numbered>;
      }
      `,
      { index: 0 },
      registry,
      { compiledTags: ['oe-numbered'] },
    );
    // `String(0)` is the attribute text the slot element carries ("0"), so the
    // child projects into `<slot name="0">` — not into the default slot.
    expect(html).toBe(
      '<oe-numbered data-oe-light data-oe-light-projected>' +
        withClaimRange(0, '<slot name="0"><span slot="0">x</span></slot>') +
        withClaimRange(1, '<slot>FB-default</slot>') +
        '</oe-numbered>',
    );
  });

  test('an empty dynamic slot value is the default slot', async () => {
    const html = await renderOf(
      `
      export function Panel(props: { slotName: string }) {
        return <oe-shell><span slot={props.slotName}>x</span></oe-shell>;
      }
      `,
      { slotName: '' },
      registry,
      { compiledTags: ['oe-shell'] },
    );
    expect(html).toBe(
      '<oe-shell data-oe-light data-oe-light-projected>' +
        withClaimRange(0, '<header><slot name="title">FB-title</slot></header>') +
        withClaimRange(1, '<slot name="rows">FB-rows</slot>') +
        withClaimRange(2, '<slot><span slot="">x</span></slot>') +
        '</oe-shell>',
    );
  });

  test('an empty Block contributes no bytes and no throw', async () => {
    const html = await renderOf(
      `
      export function Panel(props: { items: Array<{ id: string; label: string }>; flag: boolean }) {
        return (
          <oe-shell>
            {props.items.map((item) => <li key={item.id} slot="rows">{item.label}</li>)}
            {props.flag ? <p>on</p> : <p>off</p>}
          </oe-shell>
        );
      }
      `,
      { items: [], flag: false },
      registry,
      { compiledTags: ['oe-shell'] },
    );
    expect(html).not.toContain('<li');
    expect(html).toBe(
      '<oe-shell data-oe-light data-oe-light-projected>' +
        withClaimRange(0, '<header><slot name="title">FB-title</slot></header>') +
        withClaimRange(1, '<slot name="rows">FB-rows</slot>') +
        withClaimRange(2, '<slot><p>off</p></slot>') +
        '</oe-shell>',
    );
  });

  test('the emitted module type-checks for dynamic slot bindings of every prop type', () => {
    // The composition name crosses the boundary as the child's own runtime
    // value, so the transport type admits it (`unknown`) and the runtime
    // coerces it. Typing the tuple as `string` made the emitted module fail
    // the compiler's own strict emission gate (TS2322) for the perfectly
    // supported `<span slot={props.slotName}>` spellings below.
    const result = compileServerComponentModule(
      `
      export function Optional(props: { slotName?: string }) {
        return <oe-shell><span slot={props.slotName}>a</span></oe-shell>;
      }
      export function Nullable(props: { slotName: string | null }) {
        return <oe-shell><span slot={props.slotName}>b</span></oe-shell>;
      }
      export function Numeric(props: { index: number }) {
        return <oe-shell><span slot={props.index}>c</span></oe-shell>;
      }
      `,
      FILE,
      { compiledTags: ['oe-shell'] },
    );
    expect(result).not.toBeNull();
    const paths = {
      '@openelement/element': [
        join(import.meta.dirname, '..', '..', '..', 'packages/element/src/index.ts'),
      ],
      '@openelement/element/internal/server': [
        join(import.meta.dirname, '..', '..', '..', 'packages/element/src/server.ts'),
      ],
    };
    expect(typeCheckEmittedModule(result!.code, FILE, { paths })).toEqual([]);
  });

  test('a light host with no default slot fails closed on default-slot Block content', async () => {
    // The serializer owns the rule and must never drop children silently: a
    // light root consumes children through projections, so default-slot
    // content with no `<slot>` to receive it is a coded rejection.
    const error = await renderErrorOf(
      `
      export function Panel(props: { items: Array<{ id: string; label: string }> }) {
        return (
          <oe-named-only>
            {props.items.map((item) => <li key={item.id}>{item.label}</li>)}
          </oe-named-only>
        );
      }
      `,
      { items: [{ id: 'a', label: 'A' }] },
      registry,
      { compiledTags: ['oe-named-only'] },
    );
    expect(error.code).toBe('OPEN_ELEMENT_COMPILED_PROGRAM_INVALID');
    expect(error.message).toContain('missing slot');
  });
});
