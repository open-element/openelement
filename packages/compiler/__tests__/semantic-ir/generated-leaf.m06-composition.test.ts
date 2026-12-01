/**
 * M06b1a-2 reusable JSX values and M06b2a component children projection
 * (emitted-module contract, Node).
 *
 * Split from `generated-leaf.test.ts` (Alpha18 wave 3b): the two describe areas
 * keep their original names and their tests are moved verbatim, so the
 * registered test ids are unchanged. Shared helpers live in
 * `generated-leaf-testlib.ts`.
 */

import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';
import { FILE, codes, generate } from './generated-leaf-testlib.ts';

describe('M06b1a-2 — reusable JSX values: one recipe per value, one projection per site', () => {
  const RECIPE_TREE = `import { signal } from '@openelement/element';
function Chip(props) {
  const tone = signal('blue');
  const chip = <i class="chip" title={tone.value}>{tone.value}</i>;
  return <div><b>a</b>{chip}<span>{chip}</span></div>;
}
`;

  test('the model links a direct JSX initializer to its recipe and `{name}` slots to sites', () => {
    const front = compileFunctionModule(RECIPE_TREE, FILE, {
      importClassifier: CLASSIFIER,
    });
    expect(front.diagnostics).toEqual([]);
    const component = front.module!.components[0]!;
    const chip = component.resources.find((resource) => resource.name === 'chip')!;
    expect(chip.kind).toBe('local');
    expect(chip.expression).toBeNull();
    expect(chip.recipeId).toBe('#recipe0');
    // A non-JSX declaration carries no recipe link.
    expect(component.resources.find((resource) => resource.name === 'tone')!.recipeId).toBeNull();
    expect(component.recipes.map((recipe) => recipe.id)).toEqual(['#recipe0']);
    const sites: string[] = [];
    const walk = (nodes: readonly ReturnType<typeof component.roots>[number][]): void => {
      for (const node of nodes) {
        if (node.kind === 'insertion-site') sites.push(node.recipeId);
        else if (node.kind === 'element' || node.kind === 'fragment') walk(node.children);
      }
    };
    walk(component.roots);
    expect(sites).toEqual(['#recipe0', '#recipe0']);
  });

  test('one createRecipe per referenced value and one insertRecipe per insertion site', () => {
    const result = generate(RECIPE_TREE);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // Mount-time recipe + the pinned root factory. The claim-time recipe is a
    // separate projection descriptor, not a second mount.
    const beforeClaim = module.slice(0, module.indexOf('function Chip__claim'));
    expect(beforeClaim.match(/createRecipe\(/g)?.length).toBe(2);
    expect(module.match(/createRecipe\(/g)?.length).toBe(3);
    expect(module).toContain('definitionOwner: __oe_scope,');
    expect(module).toContain(`source: ${JSON.stringify(`${FILE}#Chip:recipe0`)},`);
    // Two `{chip}` slots: two projections of the SAME recipe variable.
    expect(module.match(/insertRecipe\(/g)?.length).toBe(2);
    expect(module.match(/insertRecipe\(__oe_scope, __oe_recipe0, /g)?.length).toBe(2);
    expect(module.match(/document\.createDocumentFragment\(\)/g)?.length).toBe(2);
    // Each projection's nodes are spread into the enclosing element (two
    // distinct projection handles, never a shared/moved region).
    const projections = [...module.matchAll(/const (__oe_projection\d+) = insertRecipe\(/g)].map(
      (match) => match[1],
    );
    expect(projections).toHaveLength(2);
    expect(new Set(projections).size).toBe(2);
    expect(
      module.match(/for \(const __oe_child of __oe_projection\d+\.nodes\) __oe_el\d+\.appendChild/g)
        ?.length,
    ).toBe(2);
  });

  test('recipe bodies stay inline in the component chunk and bind refresh on the recipe scope', () => {
    const module = generate(RECIPE_TREE).module!;
    expect(module.match(/mount\(__oe_recipeScope\d+\) \{/g)?.length).toBe(1);
    expect(module).toContain('const __oe_recipeNodes');
    expect(module).toContain('return __oe_recipeNodes');
    // The dynamic text inside the recipe target subscribes on the recipe
    // instance scope, not on the component mount scope.
    // Both the recipe attribute and its text child read `tone`, each with its
    // own refresh closure bound on the recipe instance scope. Claim repeats
    // that pair on the claim-time recipe scope.
    const beforeClaim = module.slice(0, module.indexOf('function Chip__claim'));
    expect(beforeClaim.match(/bindSignalWrites\(__oe_recipeScope\d+, tone, "tone"/g)?.length).toBe(
      2,
    );
    expect(module.match(/bindSignalWrites\(__oe_recipeScope\d+, tone, "tone"/g)?.length).toBe(4);
  });

  test('mixed intrinsic/insertion siblings keep authored order in the sink', () => {
    const module = generate(`import { signal } from '@openelement/element';
function C(props) {
  const chip = <i>c</i>;
  return <div><b>b</b>{chip}<u>u</u></div>;
}
`).module!;
    const before = module.indexOf('document.createElement("b")');
    const insertion = module.indexOf('insertRecipe(');
    const after = module.indexOf('document.createElement("u")');
    expect(before).toBeGreaterThanOrEqual(0);
    expect(insertion).toBeGreaterThan(before);
    expect(after).toBeGreaterThan(insertion);
  });

  test('a recipe target may be a component reference (M06b1a-1 prop rules apply)', () => {
    const result = generate(`function Row(props) { return <li>{props.text}</li>; }
function C(props) { const row = <Row text={props.label} />; return <ul>{row}{row}</ul>; }
`);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // The recipe body calls the child mount on a fresh child scope of the
    // recipe scope (the recipe instance owns the child instance).
    expect(module.match(/mount\(__oe_recipeScope\d+\) \{/g)?.length).toBe(1);
    const beforeClaim = module.slice(0, module.indexOf('function C__claim'));
    expect(
      beforeClaim.match(/const __oe_childScope\d+ = __oe_recipeScope\d+\.child\(\);/g)?.length,
    ).toBe(1);
    expect(
      module.match(
        /__oe_childNodes\d+ = Row__mount\(__oe_childScope\d+, __oe_childProps\d+, __oe_childHost\d+\)/g,
      )?.length,
    ).toBe(1);
    // Props stay per-read getters over the DEFINING mount scope, never cached.
    expect(module).toContain('get text() { return (props . label); },');
    // The child refresh channel is the defining-scope dependency set supplied by
    // the defining component's mount host.
    expect(module).toContain('propDeps: [...__oe_host.propDeps]');
    expect(result.requiredProps).toEqual(['props']);
    expect(result.requiresPropsChanged).toBe(true);
    expect(module.match(/insertRecipe\(__oe_scope, __oe_recipe0, /g)?.length).toBe(2);
  });

  test('insertion sites in condition branches and list entries use their live descendant scope', () => {
    const result = generate(`import { signal } from '@openelement/element';
function C(props) {
  const chip = <b>a</b>;
  const items = signal([1]);
  return <div>{props.ok ? <p>{chip}</p> : <i>{chip}</i>}<ul>{items.value.map((it) => <li>{chip}</li>)}</ul></div>;
}
`);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // One recipe, three projections, each on the owner of its generated builder
    // (a live descendant of the definition owner, so M04 lineage admits it).
    expect(module.match(/createRecipe\(/g)?.length).toBe(2);
    expect(module.match(/insertRecipe\(/g)?.length).toBe(3);
    expect(module).toMatch(/insertRecipe\(__oe_whenThenScope\d+, __oe_recipe0, /);
    expect(module).toMatch(/insertRecipe\(__oe_whenElseScope\d+, __oe_recipe0, /);
    expect(module).toMatch(/insertRecipe\(__oe_eachScope\d+, __oe_recipe0, /);
  });

  test('a declaration no insertion site reaches emits no recipe', () => {
    const result = generate(
      'function C(props) { const unused = <i>u</i>; return <p>plain</p>; }\n',
    );
    expect(result.module).not.toBeNull();
    // Only the root factory's createRecipe: the reusable value is never inserted.
    expect(result.module!.match(/createRecipe\(/g)?.length).toBe(1);
    // `insertRecipe` is imported unconditionally; no site may CALL it.
    expect(result.module).not.toMatch(/insertRecipe\(/);
  });

  test('a list mapper parameter shadows a same-named component recipe', () => {
    const result = generate(`import { signal } from '@openelement/element';
function C(props) {
  const x = <b>recipe</b>;
  const items = signal([]);
  return <div><ul>{items.value.map((x) => <li>{x}</li>)}</ul></div>;
}
`);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // The `{x}` slot reads the ENTRY, never the component-scope reusable value.
    expect(module).toContain('displayValue((x))');
    expect(module).not.toMatch(/insertRecipe\(/);
    expect(module.match(/createRecipe\(/g)?.length).toBe(1);
  });

  test('generated recipe modules are deterministic and parse as JavaScript', () => {
    const first = generate(RECIPE_TREE).module!;
    expect(generate(RECIPE_TREE).module).toBe(first);
    const source = ts.createSourceFile(
      'leaf.js',
      first,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.JS,
    );
    const parseDiagnostics =
      (source as unknown as { parseDiagnostics?: readonly unknown[] }).parseDiagnostics ?? [];
    expect(parseDiagnostics).toHaveLength(0);
  });

  test('JSX inside a non-initializer expression still fails closed (superseded whole-component refusal)', () => {
    // The M06b1a-1 whole-component `OEIR_LEAF_UNSUPPORTED_RECIPE` refusal is
    // superseded by the admitted path above; the code now pins only the
    // non-direct-initializer boundary: the lowered text still carries the M02
    // `__oe_recipe_ref` placeholder and no recipe is defined for it.
    const result = generate(
      'function C(props) { return <main title={props.ok ? <b>a</b> : <i>b</i>}></main>; }\n',
    );
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_UNSUPPORTED_RECIPE']);
    expect(result.diagnostics[0]!.message).toContain('recipe reference');
  });

  test('a reusable JSX value read as an expression value fails closed', () => {
    const result = generate(
      'function C(props) { const x = <b>a</b>; return <p>{x && <i>y</i>}</p>; }\n',
    );
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_UNSUPPORTED_RECIPE']);
    expect(result.diagnostics[0]!.message).toContain('projected with {x}');
  });

  test('children projection inside a recipe target fails closed', () => {
    const result = generate(
      'function C(props) { const x = <div>{props.children}</div>; return <p>{x}</p>; }\n',
    );
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_UNSUPPORTED_NODE']);
    expect(result.diagnostics[0]!.message).toContain('children projection');
  });

  test('a recipe cycle is refused with its path and a coded diagnostic', () => {
    const self = generate('function C(props) { const x = <div>{x}</div>; return <p>{x}</p>; }\n');
    expect(self.module).toBeNull();
    expect(codes(self)).toEqual(['OEIR_LEAF_RECIPE_CYCLE']);
    expect(self.diagnostics[0]!.message).toContain(
      'recipe insertion cycle: C#recipe0 -> C#recipe0',
    );
    // A component reached through a recipe target closes the same cycle.
    const throughComponent = generate(
      'function A(props) { const x = <A />; return <div>{x}</div>; }\n',
    );
    expect(throughComponent.module).toBeNull();
    expect(codes(throughComponent)).toEqual(['OEIR_LEAF_RECIPE_CYCLE']);
    expect(throughComponent.diagnostics[0]!.message).toContain(
      'recipe insertion cycle: A -> A#recipe0 -> A',
    );
    // Mutually inserted recipes are still one cycle path.
    const mutual = generate(
      'function C(props) { const a = <div>{b}</div>; const b = <span>{a}</span>; return <p>{a}</p>; }\n',
    );
    expect(mutual.module).toBeNull();
    expect(codes(mutual)).toEqual(['OEIR_LEAF_RECIPE_CYCLE']);
    expect(mutual.diagnostics[0]!.message).toContain(
      'recipe insertion cycle: C#recipe0 -> C#recipe1 -> C#recipe0',
    );
  });
});

describe('M06b2a — component children projection: one children recipe per ref site', () => {
  const FRAME = `function Frame(props) { return <div>{props.children}</div>; }
function C(props) { return <Frame><b>x</b></Frame>; }
`;
  const CHILDREN_TREE = `import { signal } from '@openelement/element';
function Frame(props) { return <section>{props.children}</section>; }
function C(props) {
  const n = signal(1);
  return <Frame><b>{props.label}</b>{n.value}</Frame>;
}
`;

  test('the model links `<Frame>…</Frame>` to one children fragment recipe', () => {
    const front = compileFunctionModule(FRAME, FILE, { importClassifier: CLASSIFIER });
    expect(front.diagnostics).toEqual([]);
    const [frame, c] = front.module!.components;
    // The child component has no reusable JSX values of its own.
    expect(frame!.recipes).toEqual([]);
    expect(c!.recipes.map((recipe) => [recipe.id, recipe.target.kind])).toEqual([
      ['#children0', 'fragment'],
    ]);
    const ref = c!.roots[0]!;
    expect(ref.kind).toBe('component-ref');
    if (ref.kind !== 'component-ref') throw new Error('unreachable');
    expect(ref.name).toBe('Frame');
    // A recipe id, never a data prop: the children channel is the recipe link.
    expect(ref.childrenRecipeId).toBe('#children0');
    expect(ref.props).toEqual([]);
    const frameRoot = frame!.roots[0]!;
    expect(frameRoot.kind).toBe('element');
    if (frameRoot.kind !== 'element') throw new Error('unreachable');
    // The child's `{props.children}` slot is a projection node, not an expression.
    expect(frameRoot.children.map((node) => node.kind)).toEqual(['children-projection']);
  });

  test('emits the children recipe once per ref site and passes it as props.children', () => {
    const result = generate(FRAME);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // Two root factories + the mount-time children recipe. Claim adds one
    // claim-time recipe with the same source label.
    const beforeClaim = module.slice(0, module.indexOf('function C__claim'));
    expect(beforeClaim.match(/createRecipe\(/g)?.length).toBe(3);
    expect(module.match(/createRecipe\(/g)?.length).toBe(4);
    // Definition site = the mount scope the ref is emitted in, one per ref site.
    expect(module).toContain(`source: ${JSON.stringify(`${FILE}#C:children0`)},`);
    expect(module.match(/const __oe_recipe0 = createRecipe\(\{/g)?.length).toBe(1);
    expect(
      beforeClaim.match(/definitionOwner: __oe_scope,\n {4}source: ".*#C:children0",/g)?.length,
    ).toBe(1);
    // The props record carries the recipe as a plain property (a recipe channel,
    // never a per-read getter and never a data attribute).
    expect(module).toMatch(/const __oe_childProps\d+ = \{\n {4}children: __oe_recipe0,/);
    expect(module).not.toMatch(/get children\(\)/);
    // The children recipe body builds the authored fragment nodes.
    expect(module).toMatch(
      /mount\(__oe_recipeScope\d+\) \{\n {6}const __oe_recipeNodes\d+ = \[\];/,
    );
    expect(module).toContain('document.createElement("b")');
    // The child mount receives the record.
    expect(module).toMatch(
      /Frame__mount\(__oe_childScope\d+, __oe_childProps\d+, __oe_childHost\d+\)/,
    );
  });

  test('one mount-level props.children read, projected once per site', () => {
    const result = generate(`function Frame(props) {
  return <><section>{props.children}</section><aside>{props.children}</aside></>;
}
function C(props) { return <Frame><i>a</i><b>b</b></Frame>; }
`);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // One read + one coded host/root check per mount, however many sites.
    // Claim repeats the same guard; it is not a second mount-time read.
    const frameMount = module.slice(
      module.indexOf('function Frame__mount'),
      module.indexOf('function Frame__claim'),
    );
    expect(frameMount.match(/const __oe_childrenRecipe = __oe_props\.children;/g)?.length).toBe(1);
    expect(frameMount.match(/OEIR_LEAF_MISSING_CHILDREN/g)?.length).toBe(1);
    expect(module.match(/const __oe_childrenRecipe = __oe_props\.children;/g)?.length).toBe(2);
    // Two sites: two projections of the SAME recipe variable ...
    expect(module.match(/insertRecipe\(__oe_scope, __oe_childrenRecipe, /g)?.length).toBe(2);
    const projections = [
      ...module.matchAll(/const (__oe_childrenProjection\d+) = insertRecipe\(/g),
    ].map((match) => match[1]);
    expect(projections).toHaveLength(2);
    expect(new Set(projections).size).toBe(2);
    // ... spread into two distinct element sinks (independent regions/owners).
    expect(
      module.match(
        /for \(const __oe_child of __oe_childrenProjection\d+\.nodes\)\n?\s*__oe_el\d+\.appendChild/g,
      )?.length,
    ).toBe(2);
  });

  test('dynamic children content refreshes on the recipe scope, not the child mount scope', () => {
    const result = generate(CHILDREN_TREE);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // A defining-scope signal read inside the children fragment.
    expect(module).toMatch(/bindSignalWrites\(__oe_recipeScope\d+, n, "n"/);
    // A defining-component props read inside the children fragment refreshes
    // through the parent host's propDeps, still bound on the recipe instance.
    expect(module).toMatch(
      /for \(const __oe_propDep of __oe_host\.propDeps\) bindSignalWrites\(__oe_recipeScope\d+, __oe_propDep, "props"/,
    );
    // The recipe scope is the one handed to the recipe mount, never the child
    // component's own mount scope.
    const recipeScope = module.match(/mount\((__oe_recipeScope\d+)\)/)?.[1];
    expect(recipeScope).toBeDefined();
    expect(module).not.toMatch(new RegExp(`bindSignalWrites\\(__oe_childScope\\d+, n, "n"`));
    expect(result.requiresPropsChanged).toBe(true);
    expect(result.requiredProps).toEqual(['props']);
    expect(result.requiredBindings).toEqual(['n']);
  });

  test('the recipe body mounts a component reference on a child of the recipe scope', () => {
    const result = generate(`function Row(props) { return <li>{props.text}</li>; }
function Frame(props) { return <ul>{props.children}</ul>; }
function C(props) { return <Frame><Row text={props.label} /></Frame>; }
`);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // The Row instance is owned by the children recipe instance: its scope is a
    // child of the recipe scope (a live descendant of C's mount scope).
    expect(module).toMatch(/const __oe_childScope\d+ = __oe_recipeScope\d+\.child\(\);/);
    expect(module).toMatch(
      /Row__mount\(__oe_childScope\d+, __oe_childProps\d+, __oe_childHost\d+\)/,
    );
    // The passed prop getter reads the DEFINING (C) scope.
    expect(module).toContain('get text() { return (props . label); },');
  });

  test('projections in condition/list builders use their live descendant scopes', () => {
    const result = generate(`function Frame(props) {
  return <div>{props.ok ? <p>{props.children}</p> : null}<ul>{props.items.map((it) => <li>{props.children}</li>)}</ul></div>;
}
function C(props) { return <Frame ok={props.ok} items={props.items}><b>x</b></Frame>; }
`);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // A branch builder's scope and a list-entry owner are fresh descendants of
    // the child instance scope handed to their builder, so M04 lineage admits
    // the projection; each site still inserts the SAME mount-level recipe.
    expect(module).toMatch(/insertRecipe\(__oe_whenThenScope\d+, __oe_childrenRecipe, /);
    expect(module).toMatch(/insertRecipe\(__oe_eachScope\d+, __oe_childrenRecipe, /);
    expect(module).not.toMatch(/insertRecipe\(__oe_scope, __oe_childrenRecipe, /);
  });

  test('multiple children in one fragment keep authored order', () => {
    const result = generate(
      'function Frame(props) { return <div>{props.children}</div>; }\nfunction C(props) { return <Frame><i>a</i><b>b</b></Frame>; }\n',
    );
    expect(result.module).not.toBeNull();
    const module = result.module!;
    const italic = module.indexOf('document.createElement("i")');
    const bold = module.indexOf('document.createElement("b")');
    expect(italic).toBeGreaterThanOrEqual(0);
    expect(bold).toBeGreaterThan(italic);
    // The recipe returns the fragment nodes in authored order.
    expect(module).toMatch(
      /__oe_recipeNodes\d+\.push\(__oe_el\d+\);\n {6}__oe_recipeNodes\d+\.push\(__oe_el\d+\);/,
    );
  });

  test('children passed to a component that does not project them are admitted (unused channel)', () => {
    const result = generate(`function Plain(props) { return <div>plain</div>; }
function C(props) { return <Plain><b>x</b></Plain>; }
`);
    expect(result.module).not.toBeNull();
    // The recipe is still emitted and passed; only projection needs a site.
    expect(result.module).toContain(`source: ${JSON.stringify(`${FILE}#C:children0`)},`);
    expect(result.module).toMatch(/const __oe_childProps\d+ = \{\n {4}children: __oe_recipe\d+,/);
    expect(result.module).not.toMatch(/insertRecipe\(/);
  });

  test('a host-supplied root instance must pass a real children recipe (coded runtime check)', () => {
    const result = generate('function Frame(props) { return <div>{props.children}</div>; }\n');
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // The root factory mounts with host.props; a plain value must fail coded
    // instead of rendering nothing: the check pins the recipe shape.
    expect(module).toContain('const __oe_childrenRecipe = __oe_props.children;');
    expect(module).toContain(
      'if (__oe_childrenRecipe == null || typeof __oe_childrenRecipe !== "object" || typeof __oe_childrenRecipe.mount !== "function" || __oe_childrenRecipe.definitionOwner == null) throw new Error("OEIR_LEAF_MISSING_CHILDREN: component \'<Frame>\' projects props.children but the mounted instance was given no children recipe");',
    );
  });

  test('a reference to a children-projecting component without JSX children fails closed', () => {
    const result = generate(
      'function Frame(props) { return <div>{props.children}</div>; }\nfunction C(props) { return <Frame />; }\n',
    );
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_MISSING_CHILDREN']);
    expect(result.diagnostics[0]!.message).toContain('passes no JSX children');
  });

  test('nested children (a children-projecting ref inside a children recipe body) fail closed', () => {
    const result = generate(`function Frame(props) { return <div>{props.children}</div>; }
function Parent(props) { return <section>{props.children}</section>; }
function C(props) { return <Frame><Parent><b>x</b></Parent></Frame>; }
`);
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_UNSUPPORTED_CHILDREN']);
    expect(result.diagnostics[0]!.message).toContain('inside a reusable JSX value body');
  });

  test('a cycle through a children recipe is refused with its path and a coded diagnostic', () => {
    const result = generate(`function A(props) { return <div>{props.children}</div>; }
function B(props) { return <span><A><B /></A></span>; }
`);
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_RECIPE_CYCLE']);
    expect(result.diagnostics[0]!.message).toContain(
      'recipe insertion cycle: A -> B#children0 -> B -> A',
    );
  });

  test('`props.children` in an expression value stays refused by the frontend', () => {
    for (const source of [
      'function C(props) { return <div title={String(props.children)}></div>; }\n',
      'function C(props) { return <div title={props.children}></div>; }\n',
      'function C(props) { return <div>{props.children && <b>x</b>}</div>; }\n',
    ]) {
      const front = compileFunctionModule(source, FILE, { importClassifier: CLASSIFIER });
      expect(front.module).toBeNull();
      expect(front.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(['OEC9042']);
      expect(front.diagnostics[0]!.message).toContain('recipe projection channel');
    }
  });

  test('an explicit `children` prop stays refused (the channel is JSX children only)', () => {
    const result = generate(
      'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row children="x" />; }\n',
    );
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_UNSUPPORTED_COMPONENT']);
    expect(result.diagnostics[0]!.message).toContain('authored as JSX children');
  });

  test('children projection output is deterministic and parses as JavaScript', () => {
    const first = generate(CHILDREN_TREE).module!;
    expect(generate(CHILDREN_TREE).module).toBe(first);
    const source = ts.createSourceFile(
      'leaf.js',
      first,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.JS,
    );
    const parseDiagnostics =
      (source as unknown as { parseDiagnostics?: readonly unknown[] }).parseDiagnostics ?? [];
    expect(parseDiagnostics).toHaveLength(0);
  });
});
