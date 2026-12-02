/**
 * M06b2c list-entry item refresh and the M05b/M06 fail-closed boundary
 * (emitted-module contract, Node).
 *
 * Split from `generated-leaf.test.ts` (Alpha18 wave 3b): the two describe areas
 * keep their original names and their tests are moved verbatim, so the
 * registered test ids are unchanged. Shared helpers live in
 * `generated-leaf-testlib.ts`.
 */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';
import { COUNTER, FILE, codes, generate } from './generated-leaf-testlib.ts';

describe('M06b2c — list-entry item refresh (unkeyed / same-key reuse)', () => {
  /**
   * The mapper parameter is re-bound by `update(next)`; a slot that reads it has
   * ZERO reactive dependencies, so its write used to be emitted statically and
   * never re-ran (first-snapshot staleness). These tests pin the registered
   * refresh closure on the entry collector. A component reference inside an
   * entry stays refused (see the M06b1a-1 suite); insertion sites inside an
   * entry are projections whose recipes refresh through their own instances.
   */

  /**
   * The bodies of the generated mount-entry `update(next) { ... }` hooks, in
   * order. The M08 list claim emits its own entry builders (adopt + create),
   * so `update` now appears more than once per list; these M06b2c assertions
   * are about the mount entry hook that a fresh mount uses.
   */
  function updateBodies(module: string): string[] {
    const claimAt = module.search(/function \w+__claim\(/);
    const mountPart = claimAt === -1 ? module : module.slice(0, claimAt);
    return [...mountPart.matchAll(/update\(next\) \{ ([^}]*) \}/g)].map((match) => match[1]!);
  }

  /** The plain refresh functions called by one entry update body. */
  function refreshCalls(body: string): string[] {
    return [...body.matchAll(/(__oe_refresh\d+)\(true\)/g)].map((match) => match[1]!);
  }

  const UNKEYED = `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{item}</li>)}</ul>;
}
`;

  test('an unkeyed entry re-runs its `{item}` write from a registered refresh', () => {
    const result = generate(UNKEYED);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    const updates = updateBodies(module);
    expect(updates).toHaveLength(1);
    // The defect was exactly `update(next) { item = next; }`: the parameter was
    // re-bound but no slot write re-ran, keeping the first render's snapshot.
    expect(updates[0]).toMatch(/^item = next; __oe_refresh\d+\(true\);$/);
    const refresh = refreshCalls(updates[0]!)[0]!;
    expect(refresh).toBeDefined();
    // The refresh re-reads the re-bound parameter (not a captured value) ...
    expect(module).toMatch(
      new RegExp(
        `function ${refresh}\\(\\) \\{\\n\\s+const __oe_textValue = displayValue\\(\\(item\\)\\);\\n\\s+if \\((__oe_text\\d+)\\.nodeValue !== __oe_textValue\\) \\1\\.nodeValue = __oe_textValue;\\n\\s+\\}`,
      ),
    );
    // ... and the initial build calls it immediately.
    expect(module).toContain(`${refresh}();`);
    // No reactive dependency exists on the slot, so only the list subscription
    // is emitted in the mount — no bogus signal binding for the entry-local name.
    const claimAt = module.search(/function \w+__claim\(/);
    const mountPart = claimAt === -1 ? module : module.slice(0, claimAt);
    expect(mountPart.match(/bindSignalWrites\(/g)).toHaveLength(1);
    expect(result.requiredBindings).toEqual(['items']);
    expect(module).not.toContain('requireBinding("item")');
  });

  test('a keyed same-key replacement uses the same update path', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
`).module!;
    // Keyed reuse: same key, changed label — the entry hook must refresh in place.
    expect(module).toMatch(/function __oe_eachKey\d+\(/);
    const updates = updateBodies(module);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatch(/^item = next; __oe_refresh\d+\(true\);$/);
    const refresh = refreshCalls(updates[0]!)[0]!;
    expect(module).toMatch(
      new RegExp(
        `function ${refresh}\\(\\) \\{\\n\\s+const __oe_textValue = displayValue\\(\\(item \\. label\\)\\);`,
      ),
    );
  });

  test('an entry-local dynamic attribute refreshes on update', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li data-id={item.id}>{item}</li>)}</ul>;
}
`).module!;
    const updates = updateBodies(module);
    expect(updates).toHaveLength(1);
    const calls = refreshCalls(updates[0]!);
    expect(calls).toHaveLength(2);
    const attributeRefresh = calls.find((name) =>
      new RegExp(
        `function ${name}\\(\\) \\{\\n\\s+const __oe_value\\d+ = attributeValueOf\\(\\(item \\. id\\)\\);`,
      ).test(module),
    );
    expect(attributeRefresh).toBeDefined();
    expect(module).toContain(`${attributeRefresh}();`);
    const textRefresh = calls.find((name) => name !== attributeRefresh)!;
    expect(module).toMatch(
      new RegExp(
        `function ${textRefresh}\\(\\) \\{\\n\\s+const __oe_textValue = displayValue\\(\\(item\\)\\);`,
      ),
    );
  });

  test('a keyed data attribute compares live values only on native HTML elements', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>
    <button data-id={item.id}>Native</button>
    <button is="oe-customized" data-id={item.id}>Customized</button>
    <oe-autonomous data-id={item.id} />
  </li>)}</ul>;
}
`).module!;
    const claimAt = module.search(/function \w+__claim\(/);
    const mountPart = claimAt === -1 ? module : module.slice(0, claimAt);
    expect(
      mountPart.match(/\.getAttribute\("data-id"\) === __oe_value\d+\) return;/g),
    ).toHaveLength(1);
    expect(mountPart.match(/\.setAttribute\("data-id", __oe_value\d+\);/g)).toHaveLength(3);
    expect(mountPart).toContain('.setAttribute("is", "oe-customized");');
  });

  test('a condition inside an entry refreshes only the condition collector', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{item.on ? <b>{item.label}</b> : <em>off</em>}</li>)}</ul>;
}
`).module!;
    // B3: the branch-internal text refresh is function-scoped inside
    // `__oe_whenThen`; it must not be registered with the entry update hook
    // (that produced a ReferenceError on entry reuse). The condition refresh is
    // registered and force-rebuilds the branch from the re-bound parameter.
    const updates = updateBodies(module);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatch(/^item = next; __oe_whenRefresh\d+\(true\);$/);
    expect(updates[0]).not.toMatch(/__oe_refresh\d+/);
    expect(module).toMatch(/const __oe_next = \(item \. on\) \? 1 : 2;/);
    // The branch text refresh still exists and is emitted inside the branch
    // builder, where the slot variable is in scope. Exact generation is
    // exercised by the real-list browser regression; this asserts the scope
    // relationship the source text carries.
    const branchRefresh =
      /function (__oe_refresh\d+)\(\) \{\n\s+const __oe_textValue = displayValue\(\(item \. label\)\);/.exec(
        module,
      )?.[1];
    expect(branchRefresh).toBeDefined();
    const thenStart = module.indexOf('function __oe_whenThen');
    const thenEnd = module.indexOf('function __oe_whenElse', thenStart);
    expect(module.indexOf(`function ${branchRefresh!}()`)).toBeGreaterThan(thenStart);
    expect(module.indexOf(`function ${branchRefresh!}()`)).toBeLessThan(thenEnd);
  });

  test('a nested list builder inside an entry re-reads the entry-local name', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{item.children.map((child) => <b>{child}</b>)}</li>)}</ul>;
}
`).module!;
    const updates = updateBodies(module);
    // Inner entry (child slot) and outer entry (nested list) both refresh.
    expect(updates).toHaveLength(2);
    expect(updates.some((body) => /^child = next; __oe_refresh\d+\(true\);$/.test(body))).toBe(
      true,
    );
    // The nested list's own refresh is registered on the SHARED entry collector.
    expect(updates.some((body) => /^item = next; __oe_eachRefresh\d+\(true\);$/.test(body))).toBe(
      true,
    );
    expect(module).toMatch(/const __oe_items = \(item \. children\);/);
  });

  test('a reusable-JSX insertion site inside an entry refreshes via its recipe instance', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  const suffix = signal('!');
  const row = <b>{suffix.value}</b>;
  return <ul>{items.value.map((item) => <li>{row}{item}</li>)}</ul>;
}
`).module!;
    // The projection is inserted on the entry owner scope (a live descendant of
    // the recipe's definition owner) ...
    expect(module).toMatch(/insertRecipe\(__oe_eachScope\d+, __oe_recipe\d+,/);
    // ... and its body subscribes on the RECIPE instance scope, so recipe
    // content never depends on the entry `update` hook.
    expect(module).toMatch(/bindSignalWrites\(__oe_recipeScope\d+, suffix, "suffix"/);
    // The entry-local `{item}` text slot (the M06b2c defect) still refreshes.
    const updates = updateBodies(module);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatch(/^item = next; __oe_refresh\d+\(true\);$/);
  });

  test('static slots outside a list entry keep the inline write (no refresh churn)', () => {
    const text = generate('function C(props) { return <p>{"plain"}</p>; }\n').module!;
    expect(text).not.toMatch(/function __oe_refresh\d+\(/);
    expect(text).toContain('.nodeValue = displayValue(("plain"));');
    const attribute = generate('function C(props) { return <p data-n={1}>x</p>; }\n').module!;
    expect(attribute).not.toMatch(/function __oe_refresh\d+\(/);
    expect(attribute).toContain('attributeValueOf((1))');
    // No `update` hook exists outside an entry builder, so nothing can go stale.
    expect(text).not.toContain('update(next)');
    expect(attribute).not.toContain('update(next)');
  });

  test('condition dependency subscriptions drop the signal value (force stays entry-update-only)', () => {
    const module = generate(`function Card(props) {
  return <div><h1>{props.title}</h1>{props.open ? <b>x</b> : null}</div>;
}
`).module!;
    // The condition refresh keeps its force parameter and guard...
    expect(module).toMatch(/function __oe_whenRefresh\d+\(force\) \{/);
    expect(module).toMatch(/if \(!force && __oe_next === __oe_whenActive\d+\) return;/);
    // ...but BOTH generated subscription sites (mount + claim) subscribe through
    // a value-dropping arrow, so `propsChanged`'s numeric value is not a force.
    const conditionSubscriptions =
      module.match(
        /__oe_bindPropWrites\(__oe_host, __oe_scope, \["open"\], \(\) => __oe_whenRefresh\d+\(\)\);/g,
      ) ?? [];
    expect(conditionSubscriptions).toHaveLength(2);
    expect(module).not.toMatch(/\["open"\], __oe_whenRefresh\d+\);/);
    // The ordinary text refresh keeps the raw callback (it ignores the value).
    expect(module).toMatch(
      /__oe_bindPropWrites\(__oe_host, __oe_scope, \["title"\], __oe_refresh\d+\);/,
    );
    expect(module).not.toMatch(/\["title"\], \(\) => __oe_refresh\d+\(\)\);/);
  });

  test('an entry condition keeps the explicit forced refresh path', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{item.on ? <b>{item.label}</b> : <em>off</em>}</li>)}</ul>;
}
`).module!;
    const updates = updateBodies(module);
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatch(/__oe_whenRefresh\d+\(true\)/);
    // The entry-update force call is NOT routed through a subscription wrapper.
    expect(module).not.toMatch(/__oe_whenRefresh\d+\(\)\(true\)/);
  });

  test('non-condition modules keep their raw subscription bytes', () => {
    const module = generate(COUNTER).module!;
    expect(module).not.toContain('() => __oe_refresh');
    expect(module).not.toContain('() => __oe_whenRefresh');
    expect(module).toMatch(/bindSignalWrites\(__oe_scope, count, "count", __oe_refresh\d+\);/);
    expect(module).toMatch(/bindSignalWrites\(__oe_scope, doubled, "doubled", __oe_refresh\d+\);/);
  });

  test('the fixed list output is deterministic and parses as JavaScript', () => {
    for (const source of [
      UNKEYED,
      `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
`,
      `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li data-id={item.id}>{item}</li>)}</ul>;
}
`,
    ]) {
      const first = generate(source).module!;
      expect(generate(source).module).toBe(first);
      const parsed = ts.createSourceFile(
        'leaf.js',
        first,
        ts.ScriptTarget.ES2022,
        true,
        ts.ScriptKind.JS,
      );
      const parseDiagnostics =
        (parsed as unknown as { parseDiagnostics?: readonly unknown[] }).parseDiagnostics ?? [];
      expect(parseDiagnostics).toHaveLength(0);
    }
  });
});

describe('M05 leaf v2 — fail-closed boundary (M05b/M06 shapes refused)', () => {
  const REFUSED: ReadonlyArray<{
    label: string;
    source: string;
    code: string;
  }> = [
    {
      label: 'component reference to a name outside the module',
      source: 'function C(props) { return <External text="x" />; }\n',
      code: 'OEIR_LEAF_UNKNOWN_COMPONENT',
    },
    // A destructured-props child is ADMITTED since A18-06 / #1820 (the child
    // lowers its parameter onto the named props record; pinned positively in
    // `generated-element.destructured-props.test.ts`).
    {
      label: 'component reference to a child that owns signal/computed resources',
      source:
        'import { signal } from "@openelement/element";\nfunction Row(props) { const n = signal(0); return <li>{n.value}</li>; }\nfunction C(props) { return <Row />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    },
    {
      label: 'event channel as a component prop',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row onHit={() => props.text} />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      label: 'class channel as a component prop',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row class={props.text} />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      label: 'children prop on a component reference',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row children="x" />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    },
    {
      label: 'style channel as a component prop',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row style={props.text} />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      // M06b2a supersedes the whole-node `children projection` refusal: a
      // `{props.children}` site in a component mount is now an admitted
      // projection (see the M06b2a suite above; the host/root boundary is the
      // coded `OEIR_LEAF_MISSING_CHILDREN` read). This row pins the remaining
      // boundary: a projection inside a reusable JSX value body is refused.
      label: 'children projection inside a reusable JSX value body',
      source: 'function C(props) { const x = <div>{props.children}</div>; return <p>{x}</p>; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_NODE',
    },
    // The dynamic `class` channel is ADMITTED since A18-06 / #1820; its phases
    // are pinned by `generated-element.class-channel.test.ts`, not as a refusal.
    {
      label: 'style channel attribute',
      source: 'function C(props) { return <div style={props.style}></div>; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      // M06b1a-2 supersedes the whole-component `OEIR_LEAF_UNSUPPORTED_RECIPE`
      // refusal: a DIRECT component-local `const x = <div/>` is now a reusable
      // recipe and every `{x}` slot an insertion site (see the M06b1a-2 suite
      // below). The code is retained for a JSX value lowered inside an
      // arbitrary expression, which keeps the M02 `__oe_recipe_ref` placeholder
      // and has no generated recipe definition.
      label: 'nested recipe (JSX in expression)',
      source:
        'function C(props) { return <main title={props.ok ? <b>a</b> : <i>b</i>}></main>; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_RECIPE',
    },
    {
      label: 'static javascript: URL',
      source: 'function C(props) { return <a href="javascript:alert(1)">x</a>; }\n',
      code: 'OEIR_LEAF_UNSAFE_ATTRIBUTE',
    },
  ];
  for (const entry of REFUSED) {
    test(`refuses ${entry.label}`, () => {
      const result = generate(entry.source);
      expect(result.module).toBeNull();
      expect(codes(result)).toContain(entry.code);
    });
  }

  test('a reserved generated-namespace binding fails closed', () => {
    const front = compileFunctionModule(
      `import { signal } from '@openelement/element';
function C(props) { const __oe_count = signal(0); return <p>{__oe_count.value}</p>; }
`,
      FILE,
      { importClassifier: CLASSIFIER },
    );
    expect(front.diagnostics).toEqual([]);
    const result = generateLeafModule(front.module!);
    expect(result.module).toBeNull();
    expect(codes(result)).toContain('OEIR_LEAF_INVALID_BINDING');
  });

  test('a module without a component fails closed', () => {
    const front = compileFunctionModule('export const value = 1;\n', FILE);
    expect(front.module).toBeNull();
    // The frontend already fails closed; the generator's direct guard is tested
    // through a synthetic empty module shape.
    const result = generateLeafModule({
      file: FILE,
      components: [],
      expressions: { expressions: [] } as never,
    });
    expect(result.module).toBeNull();
    expect(codes(result)).toContain('OEIR_LEAF_MISSING_COMPONENT');
  });

  test('the generator is not exported from the package entry', () => {
    const entry = readFileSync(new URL('../../src/compiler.ts', import.meta.url), 'utf8');
    expect(entry).not.toContain('generated-leaf');
    expect(entry).not.toContain('generateLeafModule');
  });

  test('the generator source contains no production wiring or class-frontend call', () => {
    const source = readFileSync(
      new URL(
        '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts',
        import.meta.url,
      ),
      'utf8',
    );
    expect(source).not.toMatch(/compileElementProgram\s*\(/);
    expect(source).not.toMatch(
      /from '\.\.\/\.\.\/semantic-core\/(compile|lower-program|emit-program)/,
    );
    expect(source).not.toMatch(/PartProgram/);
    expect(source).not.toMatch(/__partProgram/);
  });
});
