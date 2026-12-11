/**
 * Parse the generated input as a void element. Claim preserves pre-claim user
 * edits and still checks the exact static attribute seed.
 */

import type { Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type * as compiledRuntime from '../../../element/src/internal/compiled/leaf-runtime.ts';
import type { LifetimeScope } from '../../../element/src/internal/compiled/lifetime-scope.ts';
import { signal as nodeSignal } from '../../../element/src/internal/signal/framework.ts';
import {
  compileFixture,
  createClaimSuite,
  ssr,
  SETUPSUITE_TIMEOUT,
} from './testlib/m08-browser-harness.ts';

const FILE = '/proj/src/input-ssr-browser.tsx';

const SOURCE = `import { signal } from '@openelement/element';
function Field(props) {
  const label = signal('x');
  return <section><input id="field" value="hello" data-kind="seed" data-tone={props.tone} required={props.required} /><span>{label.value}</span></section>;
}
function PropertyField(props) {
  return <form><input id="field" value={props.value} /><output>{props.label}</output></form>;
}
`;

const FIELD_FIXTURE = compileFixture(SOURCE, FILE);
const FIELD_HTML = (() => {
  const label = nodeSignal('x');
  return ssr(FIELD_FIXTURE.loaded, 'Field')(
    { tone: 'warm', required: true },
    { bindings: { label } },
  );
})();

const EXPECTED_FIELD_HTML =
  '<section><input id="field" value="hello" data-kind="seed" data-tone="warm" required=""><span><!--oe:t:0-->x<!--oe:/t:0--></span></section>';

const { setupSuite, teardownSuite, newPage } = createClaimSuite('input SSR');
beforeAll(setupSuite, SETUPSUITE_TIMEOUT);
afterAll(teardownSuite);

interface MutationNote {
  readonly type: string;
  readonly target: string;
  readonly attribute: string | null;
}

interface ClaimResult {
  readonly html: string;
  readonly expected: string;
  readonly error: string | null;
  readonly mutations: readonly MutationNote[];
  readonly sameInput: boolean;
  readonly sameSection: boolean;
  readonly focused: boolean;
  readonly selection: { start: number; end: number; direction: string } | null;
  readonly value: string;
  readonly defaultValue: string;
  readonly valueAttribute: string | null;
  readonly attributeOrder: readonly string[];
  readonly attributeValues: Readonly<Record<string, string>>;
  readonly text: string;
  readonly textAfterUpdate: string;
  readonly valueAfterUpdate: string;
  readonly selectionAfterUpdate: { start: number; end: number; direction: string } | null;
  readonly focusedAfterUpdate: boolean;
  readonly domAfterDispose: boolean;
}

function runClaim(page: Page, html: string, expected: string, edit: boolean): Promise<ClaimResult> {
  return page.evaluate(
    ({ html, expected, edit }) => {
      interface SignalLike<T> {
        value: T;
      }
      interface Scope {
        dispose(detach?: boolean): void;
      }
      interface Projection {
        readonly nodes: readonly Node[];
        dispose(detach?: boolean): void;
      }
      interface Runtime {
        claimRecipe(owner: unknown, recipe: unknown, parent: Node): Projection;
        LifetimeScope: new () => Scope;
        signal<T>(value: T): SignalLike<T>;
      }
      const runtime = (window as unknown as { __oeRuntime: Runtime }).__oeRuntime;
      const factories = (
        window as unknown as {
          __oeModule: Record<string, (owner: unknown, host: unknown) => unknown>;
        }
      ).__oeModule;
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.append(host);
      const section = host.firstElementChild as HTMLElement;
      const input = section.querySelector('input') as HTMLInputElement;

      if (edit) {
        input.value = 'typed by user';
        input.focus();
        input.setSelectionRange(2, 6, 'forward');
      }

      const mutations: MutationNote[] = [];
      const observer = new MutationObserver((list) => {
        for (const record of list) {
          mutations.push({
            type: record.type,
            target: record.target.nodeName,
            attribute: record.attributeName,
          });
        }
      });
      observer.observe(host, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
      });

      const label = runtime.signal('x');
      const props = { tone: 'warm', required: true };
      const hostRecord = { props, bindings: { label }, propsChanged: runtime.signal(0) };
      const scope = new runtime.LifetimeScope();
      const recipe = factories.createFieldRecipe!(scope, hostRecord);
      let claimed: Projection | undefined;
      let error: string | null = null;
      try {
        claimed = runtime.claimRecipe(scope, recipe, host);
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught);
      }
      for (const record of observer.takeRecords()) {
        mutations.push({
          type: record.type,
          target: record.target.nodeName,
          attribute: record.attributeName,
        });
      }
      observer.disconnect();

      const attributes = [...input.attributes];
      const attributeValues: Record<string, string> = {};
      for (const attribute of attributes) attributeValues[attribute.name] = attribute.value;
      const textNode = section.querySelector('span') as HTMLElement;
      const beforeUpdate = {
        value: input.value,
        defaultValue: input.defaultValue,
        valueAttribute: input.getAttribute('value'),
        selection: {
          start: input.selectionStart ?? -1,
          end: input.selectionEnd ?? -1,
          direction: input.selectionDirection ?? '',
        },
        focused: document.activeElement === input,
        text: textNode.textContent ?? '',
      };

      label.value = 'next';
      const afterUpdate = {
        text: textNode.textContent ?? '',
        value: input.value,
        selection: {
          start: input.selectionStart ?? -1,
          end: input.selectionEnd ?? -1,
          direction: input.selectionDirection ?? '',
        },
        focused: document.activeElement === input,
      };
      claimed?.dispose(false);
      const domAfterDispose = host.firstElementChild === section && section.contains(input);

      return {
        html,
        expected,
        error,
        mutations,
        sameInput: section.querySelector('input') === input,
        sameSection: host.firstElementChild === section,
        focused: beforeUpdate.focused,
        selection: beforeUpdate.selection,
        value: beforeUpdate.value,
        defaultValue: beforeUpdate.defaultValue,
        valueAttribute: beforeUpdate.valueAttribute,
        attributeOrder: attributes.map((attribute) => attribute.name),
        attributeValues,
        text: beforeUpdate.text,
        textAfterUpdate: afterUpdate.text,
        valueAfterUpdate: afterUpdate.value,
        selectionAfterUpdate: afterUpdate.selection,
        focusedAfterUpdate: afterUpdate.focused,
        domAfterDispose,
      };
    },
    { html, expected, edit },
  );
}

describe('M08 input SSR → parse → pre-claim user edit → claim (Chromium LOCAL)', () => {
  test('the Node-produced input SSR bytes are the exact ordered open-tag form', () => {
    expect(FIELD_HTML).toBe(EXPECTED_FIELD_HTML);
    expect(FIELD_HTML).not.toContain('</input>');
    expect(FIELD_FIXTURE.module).toContain('function PropertyField__claim');
    expect(FIELD_FIXTURE.module).toContain('function PropertyField__ssr');
  });

  test('claim preserves live value/focus/selection and the default seed with 0 mutations', async () => {
    const page = await newPage(FIELD_FIXTURE);
    try {
      const result = await runClaim(page, FIELD_HTML, EXPECTED_FIELD_HTML, true);
      expect(result.error).toBeNull();
      expect(result.mutations).toEqual([]);
      expect(result.sameInput).toBe(true);
      expect(result.sameSection).toBe(true);
      expect(result.focused).toBe(true);
      expect(result.selection).toEqual({ start: 2, end: 6, direction: 'forward' });
      // The live property is the user's, not the server seed.
      expect(result.value).toBe('typed by user');
      // The attribute/default seed stays the server value; the claim did not
      // copy the user's live input into it to fake a user-input seed.
      expect(result.defaultValue).toBe('hello');
      expect(result.valueAttribute).toBe('hello');
      expect(result.attributeOrder).toEqual(['id', 'value', 'data-kind', 'data-tone', 'required']);
      expect(result.attributeValues).toMatchObject({
        id: 'field',
        value: 'hello',
        'data-kind': 'seed',
        'data-tone': 'warm',
        required: '',
      });
      expect(result.text).toBe('x');
      expect(result.textAfterUpdate).toBe('next');
      // An unrelated dynamic-text update does not clobber the user's input.
      expect(result.valueAfterUpdate).toBe('typed by user');
      expect(result.selectionAfterUpdate).toEqual({ start: 2, end: 6, direction: 'forward' });
      expect(result.focusedAfterUpdate).toBe(true);
      expect(result.domAfterDispose).toBe(true);
    } finally {
      await page.close();
    }
  });

  test('a reordered static attribute seed fails closed and keeps the user edit', async () => {
    const reordered = EXPECTED_FIELD_HTML.replace(
      '<input id="field" value="hello"',
      '<input value="hello" id="field"',
    );
    expect(reordered).not.toBe(EXPECTED_FIELD_HTML);
    const page = await newPage(FIELD_FIXTURE);
    try {
      const result = await runClaim(page, reordered, EXPECTED_FIELD_HTML, true);
      expect(result.error).toContain('OEIR_LEAF_CLAIM_MISMATCH');
      expect(result.error).toContain('out of order');
      expect(result.mutations).toEqual([]);
      expect(result.sameInput).toBe(true);
      expect(result.value).toBe('typed by user');
      expect(result.defaultValue).toBe('hello');
      expect(result.focused).toBe(true);
      expect(result.selection).toEqual({ start: 2, end: 6, direction: 'forward' });
      expect(result.text).toBe('x');
      expect(result.textAfterUpdate).toBe('x');
      expect(result.valueAfterUpdate).toBe('typed by user');
      expect(result.domAfterDispose).toBe(true);
    } finally {
      await page.close();
    }
  });

  test.each([
    { seed: 'hello', edit: 'typed', initial: 'hello', claimedValue: 'typed' },
    { seed: 'hello', edit: '', initial: 'hello', claimedValue: '' },
    { seed: '', edit: null, initial: '', claimedValue: '' },
    { seed: '', edit: null, initial: 'client initial', claimedValue: 'client initial' },
    {
      seed: 'hello',
      edit: 'typed',
      initial: 'explicit override',
      claimedValue: 'explicit override',
    },
  ])(
    'bound input with SSR $seed, edit $edit, and initial model $initial',
    async ({ seed, edit, initial, claimedValue }) => {
      const page = await newPage(FIELD_FIXTURE);
      try {
        const html = ssr(FIELD_FIXTURE.loaded, 'PropertyField')({ value: seed, label: 'initial' });
        const result = await page.evaluate(
          ({ html, edit, initial }) => {
            const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
              __oeRuntime: Pick<typeof compiledRuntime, 'claimRecipe'> & {
                LifetimeScope: new () => LifetimeScope;
                signal: typeof nodeSignal;
              };
              __oeModule: {
                createPropertyFieldRecipe(
                  owner: LifetimeScope,
                  hostRecord: {
                    props: { value: string; label: string };
                    propsChanged: ReturnType<typeof nodeSignal<number>>;
                  },
                ): Parameters<typeof compiledRuntime.claimRecipe>[1];
              };
            };
            const host = document.createElement('div');
            host.innerHTML = html;
            document.body.append(host);
            const form = host.querySelector('form')!;
            const field = form.querySelector('input')!;
            const label = form.querySelector('output')!;
            if (edit !== null) field.value = edit;

            const props = { value: initial, label: 'initial' };
            const propsChanged = runtime.signal(0);
            const scope = new runtime.LifetimeScope();
            const claimed = runtime.claimRecipe(
              scope,
              factories.createPropertyFieldRecipe(scope, { props, propsChanged }),
              host,
            );
            const afterClaim = {
              sameNode: host.querySelector('input') === field,
              value: field.value,
              defaultValue: field.defaultValue,
            };
            props.label = 'changed label';
            propsChanged.value++;
            const afterUnrelatedUpdate = { value: field.value, label: label.textContent };
            props.value = 'bound update';
            propsChanged.value++;
            const afterBoundUpdate = { value: field.value, defaultValue: field.defaultValue };
            form.reset();
            const afterReset = field.value;
            claimed.dispose(false);
            return { afterClaim, afterUnrelatedUpdate, afterBoundUpdate, afterReset };
          },
          { html, edit, initial },
        );
        expect(result.afterClaim).toEqual({
          sameNode: true,
          value: claimedValue,
          defaultValue: seed,
        });
        expect(result.afterUnrelatedUpdate).toEqual({
          value: claimedValue,
          label: 'changed label',
        });
        expect(result.afterBoundUpdate).toEqual({ value: 'bound update', defaultValue: seed });
        expect(result.afterReset).toBe(seed);
      } finally {
        await page.close();
      }
    },
  );
});
