/**
 * A2 — class/style host attributes on the compiled host.
 *
 * Split from `server-component-composition.test.ts` (Alpha18 wave 3b): the
 * describe area keeps its original name and its tests are moved verbatim, so
 * the registered test ids are unchanged; shared helpers live in
 * `server-component-composition-testlib.ts`.
 */

import { beforeAll, describe, expect, test, afterAll } from 'vitest';
import { compileServerComponentModule } from '../src/internal/compiler/semantic-core/server-component.ts';
import { CompiledElementError } from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  FILE,
  generatedHost,
  importEmitted,
  islandSource,
  setupSuite,
  teardownSuite,
  withRegistry,
} from './server-component-composition-testlib.ts';
import type { GeneratedHost, Props } from './server-component-composition-testlib.ts';

beforeAll(setupSuite);
afterAll(teardownSuite);

describe('A2 — class/style host attributes on the compiled host', () => {
  /**
   * A light-root compiled host with a single default slot (no properties).
   *
   * A one-node template needs no static-sibling range, so its producer writes no
   * claim anchors: the expected bytes below differ from the retired class host's
   * only where the generated lane's own wire genuinely differs (the bare-attribute
   * spelling in the presence row).
   */
  let plainRegistry: ReadonlyMap<string, GeneratedHost>;

  beforeAll(async () => {
    const plainHost = await generatedHost(
      islandSource(
        'oe-plain',
        'light',
        `
      <slot></slot>`,
      ),
      'oe-plain',
    );
    plainRegistry = new Map([['oe-plain', plainHost]]);
  });

  async function hostHtml(source: string, props: Props): Promise<string> {
    const result = compileServerComponentModule(source, FILE, { compiledTags: ['oe-plain'] });
    if (result === null)
      throw new Error('the module compiled to nothing; a component was expected');
    const mod = (await importEmitted(result.code, FILE)) as Record<
      string,
      (props: Props) => string
    >;
    const component = mod.Panel;
    if (typeof component !== 'function') {
      throw new Error('the generated module did not export the component Panel');
    }
    return withRegistry(plainRegistry, () => component(props));
  }

  test('static class/style strings ride the host tag verbatim', async () => {
    const html = await hostHtml(
      `
      export function Panel() {
        return <oe-plain class="card" style="color:red"></oe-plain>;
      }
      `,
      {},
    );
    expect(html).toBe(
      '<oe-plain class="card" style="color:red" data-oe-light><slot></slot></oe-plain>',
    );
  });

  test('a class array value normalizes through classValueOf (space-joined, falsy dropped)', async () => {
    // The supported authoring form for a runtime class value is the property
    // binding (`class={props.cls}`); an inline array literal is outside the
    // attribute grammar (OEC9011), so the array arrives at runtime.
    const html = await hostHtml(
      `
      export function Panel(props: { cls: string[] }) {
        return <oe-plain class={props.cls}></oe-plain>;
      }
      `,
      { cls: ['base', 'wide'] },
    );
    expect(html).toBe('<oe-plain class="base wide" data-oe-light><slot></slot></oe-plain>');
  });

  test('an inline conditional class on a compiled host is a compile-boundary rejection (OEC9011)', () => {
    // The admitted spelling of a conditional class value on a custom-element
    // host is a property binding (the record form below); the inline ternary
    // is admitted on intrinsic elements only — `lower-program.ts` keeps the
    // custom-host diagnostic deliberately ("custom-element hosts keep today's
    // diagnostics") rather than growing a second lowering form. Pinned here so
    // the boundary cannot silently change.
    let thrown: unknown;
    try {
      compileServerComponentModule(
        `
        export function Panel(props: { active: boolean }) {
          return <oe-plain class={props.active ? 'on' : 'off'}></oe-plain>;
        }
        `,
        FILE,
        { compiledTags: ['oe-plain'] },
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    expect((thrown as CompiledElementError).diagnostics.map((d) => d.code)).toEqual(['OEC9011']);
  });

  test('a class record value is the admitted conditional spelling and normalizes through classValueOf', async () => {
    const html = await hostHtml(
      `
      export function Panel(props: { cls: Record<string, boolean> }) {
        return <oe-plain class={props.cls}></oe-plain>;
      }
      `,
      { cls: { on: true, off: false } },
    );
    expect(html).toBe('<oe-plain class="on" data-oe-light><slot></slot></oe-plain>');
  });

  test('a class record (truthy keys only, sorted) normalizes through classValueOf', async () => {
    const html = await hostHtml(
      `
      export function Panel(props: { cls: Record<string, boolean> }) {
        return <oe-plain class={props.cls}></oe-plain>;
      }
      `,
      { cls: { wide: true, narrow: false, tall: true } },
    );
    expect(html).toBe('<oe-plain class="tall wide" data-oe-light><slot></slot></oe-plain>');
  });

  test('a style record normalizes through styleValueOf (sorted, kebab-cased)', async () => {
    const html = await hostHtml(
      `
      export function Panel(props: { st: Record<string, string> }) {
        return <oe-plain style={props.st}></oe-plain>;
      }
      `,
      { st: { color: 'red', fontSize: '1em' } },
    );
    expect(html).toBe(
      '<oe-plain style="color:red;font-size:1em" data-oe-light><slot></slot></oe-plain>',
    );
  });

  test('a style array normalizes through styleValueOf (semicolon-joined)', async () => {
    const html = await hostHtml(
      `
      export function Panel(props: { st: string[] }) {
        return <oe-plain style={props.st}></oe-plain>;
      }
      `,
      { st: ['color:red', 'display:block'] },
    );
    expect(html).toBe(
      '<oe-plain style="color:red;display:block" data-oe-light><slot></slot></oe-plain>',
    );
  });

  test('empty class/style values omit the attribute (the element path omits them too)', async () => {
    const html = await hostHtml(
      `
      export function Panel(props: { cls: string; st: string }) {
        return <oe-plain class={props.cls} style={props.st}></oe-plain>;
      }
      `,
      { cls: '', st: '' },
    );
    expect(html).toBe('<oe-plain data-oe-light><slot></slot></oe-plain>');
  });

  test('null/undefined class/style values omit the attribute', async () => {
    const html = await hostHtml(
      `
      export function Panel(props: { cls?: string | null; st?: string | null }) {
        return <oe-plain class={props.cls} style={props.st}></oe-plain>;
      }
      `,
      { cls: null, st: undefined },
    );
    expect(html).toBe('<oe-plain data-oe-light><slot></slot></oe-plain>');
  });

  test('boolean and presence-only undeclared attributes keep presence semantics', async () => {
    const html = await hostHtml(
      `
      export function Panel(props: { on: boolean; off: boolean }) {
        return <oe-plain hidden data-x="1" data-on={props.on} data-off={props.off}></oe-plain>;
      }
      `,
      { on: true, off: false },
    );
    // The generated light host writes every host attribute as a canonical
    // `name="value"` pair, so a presence-only boolean reaches the wire with the
    // empty value (`data-on=""`) instead of the retired class host's bare
    // spelling (`data-on`). Presence vs absence is the fact this row pins and it
    // is unchanged: the TRUE name is present with an empty value, the FALSE name
    // is absent, and the authored `hidden=""` / `data-x="1"` keep their bytes.
    expect(html).toBe(
      '<oe-plain hidden="" data-x="1" data-on="" data-oe-light><slot></slot></oe-plain>',
    );
  });
});
