/**
 * Evaluate dynamic SSR with real props getters and host bindings before handing
 * the bytes to the browser parser and claimant. Keep source-map decoding and
 * text-slot boundaries visible across that transition.
 */

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { STREAM_FRAME_URL_ATTRIBUTES } from '@openelement/protocol/stream-frame-policy';
import {
  claimPage,
  compileFixture,
  createClaimSuite,
  ssr,
  SETUPSUITE_TIMEOUT,
  type CompiledFixture,
} from './testlib/m08-browser-harness.ts';
import { instantiate } from './testlib/leaf-runtime.ts';
import { computed, signal } from '../../../element/src/internal/signal/framework.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';

const FILE = '/proj/src/dynamic-ssr.tsx';

const SOURCE = `import { signal, computed } from '@openelement/element';
function Plain(props) {
  return <p id="a" class="b">x & y</p>;
}
function Dynamic(props) {
  const count = signal(1);
  const doubled = computed(() => count.value * 2);
  const shown = signal(false);
  return (
    <section id="s" title={props.title} data-n={count.value} hidden={shown.value}>
      <p>{props.label}</p>
      <span>{doubled.value}</span>
    </section>
  );
}
function Localized(props) {
  const label = props.label + '!';
  return <p>{label}</p>;
}
function MixedText(props) {
  return <p>{props.a}: {props.b}</p>;
}
function EmptyText(props) {
  return <p>{props.value}</p>;
}
function Link(props) {
  return <a href={props.url}>go</a>;
}
function Conditional(props) {
  return <section>{props.ok ? <p>on</p> : <em>off</em>}</section>;
}
function Listed(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item}>{item}</li>)}</ul>;
}
function Propertied(props) {
  return <div value={props.value}>x</div>;
}
function Voided(props) {
  return <div><br /></div>;
}
function Reused(props) {
  const item = <i>a</i>;
  return <div>{item}</div>;
}
function Mixed(props) {
  const label = signal('a');
  return <div><section><i>a</i><i>b</i></section><span>{label.value}</span></div>;
}
function Leaf(props) {
  return <p>x</p>;
}
function Composed(props) {
  return <div><Leaf /></div>;
}
`;

function fixture(): CompiledFixture {
  return compileFixture(SOURCE, FILE);
}

function dynamicHost(): {
  readonly host: { readonly bindings: Record<string, unknown> };
  readonly count: { value: number };
  readonly doubled: { readonly value: number };
  readonly shown: { value: boolean };
} {
  const count = signal(12);
  const doubled = computed(() => count.value * 2);
  const shown = signal(false);
  return { host: { bindings: { count, doubled, shown } }, count, doubled, shown };
}

describe('M08-1b dynamic SSR producer — Node contract', () => {
  let generated: CompiledFixture;

  beforeAll(() => {
    generated = fixture();
  });

  test('the static interface is unchanged: `Plain__ssr()` takes no arguments', () => {
    expect(generated.module).toContain('export function Plain__ssr() {');
    expect(ssr(generated.loaded, 'Plain')()).toBe('<p id="a" class="b">x &amp; y</p>');
  });

  test('dynamic text/attribute/boolean evaluate from props and host bindings', () => {
    const { host, count, shown } = dynamicHost();
    const render = ssr(generated.loaded, 'Dynamic');
    const html = render({ title: 'a&b"c', label: 'x<y' }, host);
    expect(html).toBe(
      '<section id="s" title="a&amp;b&quot;c" data-n="12"><p><!--oe:t:0-->x&lt;y<!--oe:/t:0--></p><span><!--oe:t:1-->24<!--oe:/t:1--></span></section>',
    );

    // Request-time, not a compile-time snapshot: mutating the signal and the
    // computed input changes the next call's bytes.
    count.value = 3;
    shown.value = true;
    expect(render({ title: 'a&b"c', label: 'x<y' }, host)).toBe(
      '<section id="s" title="a&amp;b&quot;c" data-n="3" hidden=""><p><!--oe:t:0-->x&lt;y<!--oe:/t:0--></p><span><!--oe:t:1-->6<!--oe:/t:1--></span></section>',
    );
  });

  test('null/undefined omits an attribute; empty string and 0 stay present', () => {
    const { host, count } = dynamicHost();
    const render = ssr(generated.loaded, 'Dynamic');
    expect(render({ title: null, label: 'a' }, host)).not.toContain(' title=');
    expect(render({ title: '', label: 'a' }, host)).toContain(' title=""');
    count.value = 0;
    expect(render({ title: 't', label: 'a' }, host)).toContain(' data-n="0"');
  });

  test('props getters are evaluated per read, and local snapshots evaluate once', () => {
    const { host } = dynamicHost();
    const render = ssr(generated.loaded, 'Dynamic');
    let reads = 0;
    const props = {
      title: 't',
      get label() {
        reads += 1;
        return 'A';
      },
    };
    render(props, host);
    expect(reads).toBe(1);

    const localized = ssr(generated.loaded, 'Localized');
    expect(localized({ label: 'x' }, { bindings: {} })).toBe(
      '<p><!--oe:t:0-->x!<!--oe:/t:0--></p>',
    );
  });

  test('a missing host binding keeps the mount identity', () => {
    const { host } = dynamicHost();
    const render = ssr(generated.loaded, 'Dynamic');
    expect(() =>
      render({ title: 't', label: 'a' }, { bindings: { ...host.bindings, shown: undefined } }),
    ).toThrow('OEIR_LEAF_MISSING_VALUE: shown');
  });

  test.each([...STREAM_FRAME_URL_ATTRIBUTES, 'hReF', 'formAction'])(
    'guards %s across all three producers',
    (name) => {
      const generated = compileFixture(
        `function Link(props) { return <a ${name}={props.url}>go</a>; }`,
        FILE,
      );
      expect(generated.module.match(/assertSafeUrlAttribute\(/g)).toHaveLength(3);
      expect(() =>
        ssr(generated.loaded, 'Link')({ url: 'data:text/html,invalid' }, { bindings: {} }),
      ).toThrow(expect.objectContaining({ code: 'OE_UNSAFE_URL_SINK' }));
    },
  );

  test.each(['srCDoc', 'ONclick', 'DATA-oe-test'])(
    'keeps the protocol refusal for a model-supplied %s',
    (name) => {
      const front = compileFunctionModule(
        'function Link(props) { return <a title={props.url}>go</a>; }',
        FILE,
        { importClassifier: CLASSIFIER },
      );
      const root = front.module!.components[0]!.roots[0]!;
      if (root.kind !== 'element') throw new Error('expected an anchor');
      Object.assign(root.attributes[0]!, { name });
      const module = generateLeafModule(front.module!).module!;
      expect(module.match(/assertSafeUrlAttribute\(/g)).toHaveLength(3);
      expect(() => ssr(instantiate(module), 'Link')({ url: 'ordinary' }, { bindings: {} })).toThrow(
        expect.objectContaining({ code: 'OE_UNSAFE_URL_SINK' }),
      );
    },
  );

  test('unsafe URL values are refused before a byte is produced; safe URLs escape', () => {
    const link = ssr(generated.loaded, 'Link');
    expect(link({ url: 'https://example.com/?a=1&b=2' }, { bindings: {} })).toBe(
      '<a href="https://example.com/?a=1&amp;b=2">go</a>',
    );
    let caught: unknown = null;
    try {
      link({ url: 'javascript:alert(1)' }, { bindings: {} });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as { code?: string }).code).toBe('OE_UNSAFE_URL_SINK');
  });

  test('conditions, keyed lists, void elements, composition and properties emit SSR producers', () => {
    // M08-2 admits a condition: its branch selection is a request-time fact, so
    // the producer is present even when both branches are static.
    expect(generated.module).toContain('function Conditional__ssr');
    const render = ssr(generated.loaded, 'Conditional');
    expect(render({ ok: true }, { bindings: {} })).toBe(
      '<section><!--oe:when--><p>on</p><!--oe:/when--></section>',
    );
    expect(render({ ok: false }, { bindings: {} })).toBe(
      '<section><!--oe:when--><em>off</em><!--oe:/when--></section>',
    );
    // M08 list: the keyed list has the same producer/claim wire.
    expect(generated.module).toContain('function Listed__ssr');
    const items = signal(['a', 'b']);
    expect(ssr(generated.loaded, 'Listed')({}, { bindings: { items } })).toBe(
      '<ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->a<!--oe:/t:0--></li><!--oe:k:s:62--><li><!--oe:t:0-->b<!--oe:/t:0--></li><!--oe:/each--></ul>',
    );
    // M08 input slice: canonical void elements are an admitted producer shape
    // (start tag + attributes, no close tag). `Voided` is fully static, so it
    // keeps the parameterless form.
    expect(generated.module).toContain('function Voided__ssr()');
    expect(ssr(generated.loaded, 'Voided')()).toBe('<div><br></div>');
    // M08 composition slice: a component reference and a reusable-JSX insertion
    // emit a server producer (the composition suite owns their bytes). The
    // `property` channel does too since F16 — its SSR form is an attribute.
    expect(generated.module).toContain('function Reused__ssr');
    expect(generated.module).toContain('function Composed__ssr');
    expect(generated.module).toContain('function Propertied__ssr');
  });

  test('SSR expression placements decode back to the authored slots', () => {
    const front = compileFunctionModule(SOURCE, FILE, { importClassifier: CLASSIFIER });
    const generated = generateLeafModule(front.module!, { authoredSource: SOURCE });
    expect(generated.sourceMap).not.toBeNull();
    const map = new TraceMap(
      generated.sourceMap as unknown as ConstructorParameters<typeof TraceMap>[0],
    );
    const ssrLine =
      generated
        .module!.split('\n')
        .findIndex((line) => line.includes('export function Dynamic__ssr')) + 1;
    const ssrPlacements = generated.placements.filter(
      (placement) => placement.generatedLine > ssrLine,
    );
    expect(ssrPlacements.length).toBeGreaterThanOrEqual(5);
    for (const placement of ssrPlacements) {
      const original = originalPositionFor(map, {
        line: placement.generatedLine,
        column: placement.generatedColumn,
      });
      expect(original.line, placement.exprId).toBe(placement.authoredLine);
      expect(original.column, placement.exprId).toBe(placement.authoredColumn);
    }
  });

  test('adjacent and empty text slots carry per-slot pairs', () => {
    const render = ssr(generated.loaded, 'MixedText');
    // Each dynamic slot has its own pair, so the parser cannot coalesce the
    // two values or the static text between them. The text-boundary browser
    // suite proves the parse -> claim -> update half.
    expect(render({ a: '1', b: '2' }, { bindings: {} })).toBe(
      '<p><!--oe:t:0-->1<!--oe:/t:0-->: <!--oe:t:1-->2<!--oe:/t:1--></p>',
    );
    // A nullish text slot is two adjacent comments and no Text bytes; the
    // claim binds the slot to null and inserts lazily only on a later update.
    expect(ssr(generated.loaded, 'EmptyText')({ value: null }, { bindings: {} })).toBe(
      '<p><!--oe:t:0--><!--oe:/t:0--></p>',
    );
  });

  test('a static directory and a dynamic slot share one producer', () => {
    // The risky interaction for the dynamic producer is the marker layer: a
    // component with a dynamic slot must still emit the same `oe:r:` pairs the
    // mount writes for a static sibling directory, or the claim would look for
    // ranges that are not in the server bytes. The bytes are asserted here;
    // the real parser + claim form is the Chromium test below.
    const label = signal('a');
    const html = ssr(generated.loaded, 'Mixed')({}, { bindings: { label } });
    expect(html).toBe(
      '<div><section>' +
        '<!--oe:r:0--><i>a</i><!--oe:/r:0-->' +
        '<!--oe:r:1--><i>b</i><!--oe:/r:1-->' +
        '</section><span><!--oe:t:0-->a<!--oe:/t:0--></span></div>',
    );
    label.value = 'z';
    expect(ssr(generated.loaded, 'Mixed')({}, { bindings: { label } })).toContain(
      '<span><!--oe:t:0-->z<!--oe:/t:0--></span>',
    );
  });

  test('the emitted module parses and is deterministic', () => {
    const second = fixture();
    expect(second.module).toBe(generated.module);
    expect(generated.module).toContain('export function Dynamic__ssr(__oe_props, __oe_host)');
    expect(generated.module).toContain('escapeText(displayValue((');
    expect(generated.module).toContain('attributeValueOf((');
    expect(generated.module).toContain('assertSafeUrlAttribute("href"');
    expect(generated.module).toContain('Boolean((');
  });
});

describe('M08-1b dynamic SSR producer — Chromium parse + claim', () => {
  const suite = createClaimSuite('dynamic SSR');
  beforeAll(suite.setupSuite, SETUPSUITE_TIMEOUT);
  afterAll(suite.teardownSuite);

  test('dynamic URL writes reject unsafe changes before mount, claim or refresh can write', async () => {
    const generated = fixture();
    const page = await suite.newPage(generated);
    try {
      const browser = await page.evaluateHandle(claimPage);
      const results = await browser.evaluate(
        ({ runtime, factories }, html) => {
          const unsafe = 'j&#10avascript:invalid';
          return ['mount', 'claim', 'refresh'].map((phase) => {
            const host = document.createElement('main');
            if (phase !== 'mount') host.innerHTML = html;
            const props = { url: phase === 'refresh' ? '/ok' : unsafe };
            const propsChanged = runtime.signal(0);
            const scope = new runtime.LifetimeScope();
            try {
              const recipe = factories.createLinkRecipe!(scope, {
                props,
                propsChanged,
                bindings: {},
              });
              if (phase === 'mount') runtime.insertRecipe(scope, recipe, host);
              else runtime.claimRecipe(scope, recipe, host);
              if (phase === 'refresh') {
                props.url = unsafe;
                propsChanged.value++;
              }
              return null;
            } catch (error) {
              return [(error as { code?: string }).code, host.innerHTML];
            } finally {
              scope.dispose();
            }
          });
        },
        ssr(generated.loaded, 'Link')({ url: '/ok' }, { bindings: {} }),
      );
      expect(results).toEqual([
        ['OE_UNSAFE_URL_SINK', ''],
        ['OE_UNSAFE_URL_SINK', '<a href="/ok">go</a>'],
        ['OE_UNSAFE_URL_SINK', '<a href="/ok">go</a>'],
      ]);
    } finally {
      await page.close();
    }
  });

  test('the parsed dynamic SSR bytes are claimed, stay unmutated, then refresh', async () => {
    const generated = fixture();
    const { host } = dynamicHost();
    const html = ssr(generated.loaded, 'Dynamic')({ title: 'a&b"c', label: 'x<y' }, host);

    const page = await suite.newPage(generated);
    try {
      const browser = await page.evaluateHandle(claimPage);
      const result = await browser.evaluate(
        async ({ runtime, factories, parse, observe }, { html, initial }) => {
          const host = parse(html);
          const parsed = host.firstChild as Element;

          const props = { title: initial.title, label: initial.label };
          const propsChanged = runtime.signal(0);
          const count = runtime.signal(initial.count);
          const doubled = runtime.computed(() => count.value * 2);
          const shown = runtime.signal(initial.shown);
          const scope = new runtime.LifetimeScope();
          const recipe = factories.createDynamicRecipe!(scope, {
            props,
            bindings: { count, doubled, shown },
            propsChanged,
          });

          const observer = observe(host);
          const projection = runtime.claimRecipe(scope, recipe, host);
          const claimMutations = observer.take().length;
          const section = host.firstChild as Element;
          const before = {
            sameNode: section === parsed,
            adopted: projection.nodes[0] === parsed,
            title: section?.getAttribute('title') ?? null,
            dataN: section?.getAttribute('data-n') ?? null,
            hidden: section?.hasAttribute('hidden') ?? false,
            pText: section?.querySelector('p')?.textContent ?? '',
            spanText: section?.querySelector('span')?.textContent ?? '',
          };

          props.label = 'z';
          propsChanged.value += 1;
          count.value = 5;
          shown.value = true;
          await Promise.resolve();
          await Promise.resolve();
          const updateMutations = observer.take().length;
          observer.disconnect();
          projection.dispose(false);
          const afterSection = host.firstChild as Element;
          return {
            claimMutations,
            ...before,
            afterPText: afterSection?.querySelector('p')?.textContent ?? '',
            afterSpanText: afterSection?.querySelector('span')?.textContent ?? '',
            afterDataN: afterSection?.getAttribute('data-n') ?? null,
            afterHidden: afterSection?.hasAttribute('hidden') ?? false,
            updateMutations,
          };
        },
        {
          html,
          initial: { label: 'x<y', count: 12, shown: false, title: 'a&b"c' },
        },
      );

      expect(result.adopted).toBe(true);
      expect(result.claimMutations).toBe(0);
      expect(result.sameNode).toBe(true);
      expect(result.title).toBe('a&b"c');
      expect(result.dataN).toBe('12');
      expect(result.hidden).toBe(false);
      expect(result.pText).toBe('x<y');
      expect(result.spanText).toBe('24');
      expect(result.afterPText).toBe('z');
      expect(result.afterSpanText).toBe('10');
      expect(result.afterDataN).toBe('5');
      expect(result.afterHidden).toBe(true);
      expect(result.updateMutations).toBeGreaterThan(0);
    } finally {
      await page.close();
    }
  }, 60_000);

  test('a static directory and a dynamic slot claim together from the server bytes', async () => {
    // The seam form: the bytes are the generated `__ssr()` output, the browser
    // parser owns the nodes, and the generated claim adopts them. The static
    // sibling directory inside the dynamic component is the interaction the
    // Node test can only check as text; here the range markers must survive
    // the real parser and the claim must consume them without a mutation.
    const generated = fixture();
    const label = signal('a');
    const html = ssr(generated.loaded, 'Mixed')({}, { bindings: { label } });

    const page = await suite.newPage(generated);
    try {
      const browser = await page.evaluateHandle(claimPage);
      const result = await browser.evaluate(
        async ({ runtime, factories, parse, observe }, { html }) => {
          const host = parse(html);
          const parsed = host.firstChild as Element;
          const section = parsed.querySelector('section') as Element;

          const label = runtime.signal('a');
          const scope = new runtime.LifetimeScope();
          const recipe = factories.createMixedRecipe!(scope, {
            props: {},
            bindings: { label },
            propsChanged: runtime.signal(0),
          });
          const observer = observe(host);
          const projection = runtime.claimRecipe(scope, recipe, host);
          const claimMutations = observer.take().length;
          const rangeComments = [...section.childNodes]
            .filter((node) => node.nodeType === 8)
            .map((node) => node.nodeValue ?? '');
          const spanText = parsed.querySelector('span')?.textContent ?? '';

          label.value = 'z';
          await Promise.resolve();
          await Promise.resolve();
          const updateMutations = observer.take().length;
          observer.disconnect();
          projection.dispose(false);
          return {
            claimMutations,
            updateMutations,
            sameNode: projection.nodes[0] === parsed,
            rangeComments,
            sectionInterior: [...section.children].map((node) => node.textContent ?? ''),
            spanText,
            afterSpanText: parsed.querySelector('span')?.textContent ?? '',
          };
        },
        { html },
      );
      expect(result.updateMutations).toBeGreaterThan(0);
      expect(result.claimMutations).toBe(0);
      expect(result.sameNode).toBe(true);
      // The server bytes carry the same paired markers the mount writes; the
      // claim consumed them rather than treating them as page content.
      expect(result.rangeComments).toEqual(['oe:r:0', 'oe:/r:0', 'oe:r:1', 'oe:/r:1']);
      expect(result.sectionInterior).toEqual(['a', 'b']);
      expect(result.spanText).toBe('a');
      expect(result.afterSpanText).toBe('z');
    } finally {
      await page.close();
    }
  }, 60_000);
});
