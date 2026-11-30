/**
 * GH #1846 (P0, silent wrong value) — a LIGHT generated island hosted by a
 * server page as `<probe-light flag-on={true}>` must SSR/render the TRUE state,
 * and keep it through the claim.
 *
 * The server-function page compiler lowers `<probe-light flag-on={flag}>` to
 * `__ssr('probe-light', { 'flag-on': flag })`. `__ssr` builds the host-attribute
 * pairs from that props record with the values the author wrote (raw `true` /
 * `false` / numbers), while the generated-element seeder matches pairs against
 * the declared (kebab-derived) attribute name and converts the matched STRING
 * through the canonical `convertFromAttribute`. A raw boolean pair used to be
 * skipped by the seeder's `typeof value === 'string'` wire filter, so a
 * multi-word boolean row fell back to its declared default (`false`) with no
 * diagnostic while the host markup still carried the presence attribute.
 *
 * This row drives the real emitted entry point (`__ssr` from the published
 * `/server` module, the exact function the compiled page calls) — not the
 * seeder helper alone — and pins every acceptance shape:
 *   - multi-word kebab-case boolean true / false / absent,
 *   - the single-word property control,
 *   - the bare-presence authoring form,
 *   - a dynamic (signal-driven) host expression rendered twice, and
 *   - claim parity: the parsed server markup upgrades to the SAME value.
 */
import { beforeAll, describe, expect, test } from 'vitest';
import { installFacadeDom, mountSerialized } from '../compiled-runtime/facade-dom.ts';

// The harness owns the platform globals BEFORE the compiled shell module
// evaluates (it captures `HTMLElement` at module scope). Dynamic imports follow
// the repo's compiled-server test pattern.
const dom = installFacadeDom();

const { createGeneratedElementClass } =
  await import('../../src/internal/compiled/generated-element/shell.ts');
const { createRecipe } = await import('../../src/internal/compiled/runtime/recipe.ts');
const { __ssr } = await import('../../src/server.ts');

const TAG = 'probe-light';
/** The verifier's residual row (#1846 acceptance bullet 4): default `true`. */
const DEFAULT_TRUE_TAG = 'probe-default-true';

/** One declared row in the public shape the compiler emits. */
interface Row {
  readonly name: string;
  readonly attribute?: string | null;
  readonly type: 'string' | 'number' | 'boolean' | 'array' | 'object';
  readonly default?: string | number | boolean;
}

/**
 * Register the light island ONCE. It renders its whole observable state into
 * `data-*` attributes so the assertion reads the state the SERVER content was
 * built from, not just the host tag (the defect is the content seed).
 */
beforeAll(() => {
  const rows: Row[] = [
    // The multi-word boolean of the defect.
    { name: 'flagOn', type: 'boolean', default: false },
    // The single-word control: its authored props key IS its property name.
    { name: 'flag', type: 'boolean', default: false },
    // A multi-word NUMBER: the same raw-value wire filter dropped it too.
    { name: 'countValue', type: 'number', default: 0 },
  ];
  const ctor = createGeneratedElementClass({
    tag: TAG,
    root: 'light',
    properties: rows as never,
    ssrProducer: (props) => {
      const record = props as Record<string, unknown>;
      const on = record.flagOn === true;
      return (
        `<i data-flag-on="${String(on)}">${on ? 'on' : 'off'}</i>` +
        `<b data-flag="${String(record.flag === true)}"></b>` +
        `<u data-count="${String(record.countValue)}"></u>`
      );
    },
    createRecipe: (owner: unknown) =>
      createRecipe({
        definitionOwner: owner as never,
        mount: () => [],
        claim: (_scope: unknown, _props: unknown, parent: Node) => [...parent.childNodes],
        createProps: () => ({}),
      }) as never,
  }) as unknown as CustomElementConstructor;
  dom.registry.define(TAG, ctor);

  // The verifier's residual row: the SAME boolean row, but its DECLARED DEFAULT
  // is `true`, so the absent HTML presence form means "use the default" — the
  // authored false has nowhere to go on the attribute wire.
  const defaultTrueCtor = createGeneratedElementClass({
    tag: DEFAULT_TRUE_TAG,
    root: 'light',
    properties: [
      { name: 'flagOn', type: 'boolean', default: true },
      // Non-boolean control: the fail-closed check must not fire for it.
      { name: 'labelValue', type: 'string', default: 'fallback' },
    ] as never,
    ssrProducer: (props) => {
      const record = props as Record<string, unknown>;
      const on = record.flagOn === true;
      return (
        `<i data-flag-on="${String(on)}">${on ? 'on' : 'off'}</i>` +
        `<b data-label="${String(record.labelValue)}"></b>`
      );
    },
    createRecipe: (owner: unknown) =>
      createRecipe({
        definitionOwner: owner as never,
        mount: () => [],
        claim: (_scope: unknown, _props: unknown, parent: Node) => [...parent.childNodes],
        createProps: () => ({}),
      }) as never,
  }) as unknown as CustomElementConstructor;
  dom.registry.define(DEFAULT_TRUE_TAG, defaultTrueCtor);
});

/**
 * Render one server page's `__ssr` host call exactly as the compiled server
 * function page emits it. The `props` record keys are the AUTHORED attribute
 * names — that is the wire the compiler produces.
 */
function ssrHost(props: Record<string, unknown>): string {
  return __ssr(TAG, props);
}

/** The same host-tag call for one explicit tag (the verifier's residual row). */
function ssrHostOf(tag: string, props: Record<string, unknown>): string {
  return __ssr(tag, props);
}

/** The host tag opening bytes (everything before the light content). */
function hostOpenTag(html: string): string {
  const end = html.indexOf('>');
  return html.slice(0, end + 1);
}

/** Claim a server-rendered host through the real upgrade/connect path. */
function claim(html: string): HTMLElement & Record<string, unknown> {
  return mountSerialized(dom, html) as unknown as HTMLElement & Record<string, unknown>;
}

/** Read one attribute off a claimed host's nth light child (facade DOM). */
function childAttribute(element: HTMLElement, index: number, name: string): string | null {
  const child = (element as unknown as { childNodes: Array<{ attributes: Map<string, string> }> })
    .childNodes[index];
  return child?.attributes.get(name) ?? null;
}

describe('multi-word kebab-case boolean host attribute (#1846)', () => {
  test('static true renders the TRUE state and keeps the presence attribute', () => {
    const html = ssrHost({ 'flag-on': true });
    // The host markup carries the boolean presence attribute (HTML truth: "").
    expect(hostOpenTag(html)).toContain('flag-on=""');
    expect(hostOpenTag(html)).toContain('data-oe-light');
    // The CONTENT is the SSR value the page authored: true, not the default.
    expect(html).toContain('data-flag-on="true"');
    expect(html).toContain('>on<');
    expect(html).not.toContain('data-flag-on="false"');
  });

  test('static false renders false (attribute absent) without flipping the default', () => {
    const html = ssrHost({ 'flag-on': false });
    expect(hostOpenTag(html)).not.toContain('flag-on');
    expect(html).toContain('data-flag-on="false"');
    expect(html).toContain('>off<');
  });

  test('an absent attribute leaves the declared default (false)', () => {
    const html = ssrHost({});
    expect(hostOpenTag(html)).not.toContain('flag-on');
    expect(html).toContain('data-flag-on="false"');
    expect(html).toContain('>off<');
  });

  test('the bare-presence authoring form (`<probe-light flag-on>`) agrees with `={true}`', () => {
    // JSX `<host flag>` lowers to `flag: ""`; attribute presence means true.
    const bare = ssrHost({ 'flag-on': '' });
    expect(hostOpenTag(bare)).toContain('flag-on=""');
    expect(bare).toContain('data-flag-on="true"');
  });

  test('the single-word property control still seeds true (supplied-name channel)', () => {
    const html = ssrHost({ flag: true });
    expect(html).toContain('data-flag="true"');
  });

  test('dynamic host expression: a signal-driven re-render flips the seeded value', () => {
    // The page's `flag` expression changes between renders; each render is a
    // fresh `__ssr` call with the new raw value, exactly like a loader-driven
    // re-render. Both directions must follow the expression.
    let flagOn = true;
    const first = ssrHost({ 'flag-on': flagOn });
    expect(first).toContain('data-flag-on="true"');

    flagOn = false;
    const second = ssrHost({ 'flag-on': flagOn });
    expect(second).toContain('data-flag-on="false"');
    expect(hostOpenTag(second)).not.toContain('flag-on');

    flagOn = true;
    const third = ssrHost({ 'flag-on': flagOn });
    expect(third).toContain('data-flag-on="true"');
  });

  test('claim parity: the upgraded host reads the SAME boolean the server rendered', () => {
    const trueElement = claim(ssrHost({ 'flag-on': true }));
    expect(trueElement.flagOn).toBe(true);
    expect(trueElement.countValue).toBe(0);
    // The adopted SSR content is not re-rendered or wiped by the claim: the
    // first child still carries the server's seeded value.
    expect(childAttribute(trueElement, 0, 'data-flag-on')).toBe('true');

    const falseElement = claim(ssrHost({ 'flag-on': false }));
    expect(falseElement.flagOn).toBe(false);
    expect(childAttribute(falseElement, 0, 'data-flag-on')).toBe('false');
  });

  test('a multi-word number on the same raw-value wire is not silently defaulted', () => {
    const html = ssrHost({ 'count-value': 7 });
    expect(html).toContain('data-count="7"');
    const element = claim(html);
    expect(element.countValue).toBe(7);
  });
});

/**
 * The independent verifier's residual row (r10-verify-silent-bugs §1.4): the
 * SAME host-attribute wire with a presence-true declared default. `false` has no
 * HTML presence form, so the serializer drops the authored pair; until this row
 * existed the seed silently fell back to the declared `true` and rendered `on`
 * with no diagnostic while the claim re-read the same default. The #1846
 * acceptance clause ("A wrong seed must never be silent: if an attribute cannot
 * be mapped, fail closed with a coded diagnostic instead of using the default")
 * therefore had a reachable hole on this exact path.
 *
 * The fold now sees the AUTHORED record before the pair list lost the fact and
 * fails closed with the family's ONLY existing code (`OEIR_LEAF_UNSEEDABLE_PROPERTY`,
 * the code the in-process channel already used for this divergence) naming the
 * property and the attribute. The rows below pin the fail-closed direction and
 * the three innocent shapes that must keep working.
 */
describe('presence-true boolean default (#1846 acceptance: never silent)', () => {
  test("the verifier's row fails closed with the coded family, naming property and attribute", () => {
    let error: unknown;
    try {
      ssrHostOf(DEFAULT_TRUE_TAG, { 'flag-on': false });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    const coded = error as Error & { code?: string };
    expect(coded.name).toBe('CompiledProgramValidationError');
    // The message is the family's existing code, not a new one...
    expect(coded.message).toContain('OEIR_LEAF_UNSEEDABLE_PROPERTY');
    // ...and names the island property and its declared attribute.
    expect(coded.message).toContain('flagOn');
    expect(coded.message).toContain('"flag-on"');
    // It is a coded OpenElement failure, not a bare throw: the projection keeps
    // the message code as the diagnostic identity the family has always used.
    expect(coded.code).toBe('OPEN_ELEMENT_COMPILED_PROGRAM_INVALID');
  });

  test('default true + authored true keeps the presence attribute and the true state', () => {
    const html = ssrHostOf(DEFAULT_TRUE_TAG, { 'flag-on': true });
    expect(hostOpenTag(html)).toContain('flag-on=""');
    expect(html).toContain('data-flag-on="true"');
    expect(html).toContain('>on<');
  });

  test('default true + absent attribute uses the declared default and the claim agrees', () => {
    const html = ssrHostOf(DEFAULT_TRUE_TAG, {});
    expect(hostOpenTag(html)).not.toContain('flag-on');
    expect(html).toContain('data-flag-on="true"');
    const element = claim(html);
    expect(element.flagOn).toBe(true);
    expect(childAttribute(element, 0, 'data-flag-on')).toBe('true');
  });

  test('default false + authored false (the CRM `customer-form` shape) is unaffected', () => {
    const html = ssrHost({ 'flag-on': false });
    expect(hostOpenTag(html)).not.toContain('flag-on');
    expect(html).toContain('data-flag-on="false"');
    // The claim reads the same absent-attribute false the server rendered.
    expect(claim(html).flagOn).toBe(false);
  });

  test('a non-boolean control on the same authored record is not refused', () => {
    const html = ssrHostOf(DEFAULT_TRUE_TAG, { 'label-value': 'authored', 'flag-on': true });
    expect(html).toContain('data-label="authored"');
    expect(html).toContain('data-flag-on="true"');
  });
});
