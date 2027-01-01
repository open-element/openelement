/**
 * ADR-0207 §4/§5 (B4-03): unified live-component JSX imports, deterministic
 * tags, call-site hydrate control and tiered props serializability.
 */
import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  analyzeModuleLiveness,
  COMPONENT_LIVENESS_DIAGNOSTIC,
} from '../../src/internal/compiler/semantic-core/component-liveness.ts';
import {
  analyzeComponentPropsContract,
  analyzeComponentJsxCallSites,
  COMPONENT_JSX_DIAGNOSTIC,
  findReservedHydratePropDeclaration,
  ISLAND_HYDRATE_ATTRIBUTE,
  reservedHydratePropDiagnostic,
} from '../../src/internal/compiler/semantic-core/component-jsx.ts';
import {
  deriveComponentTag,
  deriveDeterministicTag,
  findTagCollisions,
} from '../../src/internal/compiler/semantic-core/component-tag.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import type { GeneratedComponentModuleResolver } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { compileServerComponentModule } from '../../src/internal/compiler/semantic-core/server-component.ts';

const COUNTER_FILE = '/proj/app/components/counter.tsx';
const COUNTER_SOURCE = `
import { signal } from '@openelement/element';
export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`;
const COUNTER_PAGE = `
import Counter from '../components/counter';
export default function HomePage() {
  return <Counter start={3} />;
}
`;

function compilePage(source: string, extra: Record<string, unknown> = {}) {
  return compileServerComponentModule(source, '/proj/app/routes/index.tsx', {
    resolveModule: (specifier) =>
      specifier === '../components/counter'
        ? { fileName: COUNTER_FILE, source: COUNTER_SOURCE }
        : undefined,
    ...extra,
  });
}

describe('deterministic short tags', () => {
  test('kebab-case with canonical oe- prefix only when needed', () => {
    expect(deriveDeterministicTag('app/components/my-counter.tsx')).toBe('my-counter');
    expect(deriveDeterministicTag('app/components/counter.tsx')).toBe('oe-counter');
    expect(deriveDeterministicTag('Counter.tsx')).toBe('oe-counter');
    expect(deriveDeterministicTag('MyCounter.tsx')).toBe('my-counter');
    expect(deriveDeterministicTag('123-card.tsx')).toBe('oe-123-card');
    expect(deriveComponentTag('counter.tsx')).toBe('oe-counter');
  });

  test('cross-directory collisions are detected naming both files', () => {
    const collisions = findTagCollisions([
      { tag: deriveDeterministicTag('a/counter.tsx'), file: 'app/components/a/counter.tsx' },
      { tag: deriveDeterministicTag('b/counter.tsx'), file: 'app/components/b/counter.tsx' },
    ]);
    expect(collisions).toHaveLength(1);
    expect(collisions[0]!.first.file).toContain('a/counter.tsx');
    expect(collisions[0]!.second.file).toContain('b/counter.tsx');
  });
});

describe('unified JSX import in server pages', () => {
  test('imported live component lowers to its deterministic tag and __ssr props', () => {
    const result = compilePage(COUNTER_PAGE)!;
    expect(result.code).toContain('__ssr("oe-counter"');
    expect(result.code).toContain('"start": (3)');
    expect(result.code).toContain('Counter');
    const callSites = (result as unknown as { callSites: Array<Record<string, unknown>> })
      .callSites;
    expect(callSites).toHaveLength(1);
    expect(callSites[0]).toMatchObject({
      component: 'Counter',
      tag: 'oe-counter',
      boundary: 'server-to-island',
      hydrateExplicit: false,
    });
  });

  test('call-site hydrate is forwarded as a host marker, never leaked as a prop', () => {
    const source = COUNTER_PAGE.replace(
      '<Counter start={3} />',
      '<Counter start={3} hydrate="visible" />',
    );
    const result = compilePage(source)!;
    expect(result.code).toContain('__ssr("oe-counter"');
    expect(result.code).toContain(ISLAND_HYDRATE_ATTRIBUTE);
    expect(result.code).toContain('"visible"');
    expect(result.code).not.toContain('"hydrate"');
    const callSites = (result as unknown as { callSites: Array<Record<string, unknown>> })
      .callSites;
    expect(callSites[0]).toMatchObject({ hydrate: 'visible', hydrateExplicit: true });
  });

  test('hydrate="only" skips SSR island markup and emits a host placeholder', () => {
    const source = COUNTER_PAGE.replace(
      '<Counter start={3} />',
      '<Counter start={3} hydrate="only" />',
    );
    const result = compilePage(source)!;
    expect(result.code).toContain('__h("oe-counter"');
    expect(result.code).not.toContain('__ssr("oe-counter"');
    expect(result.code).not.toContain('"hydrate"');
  });

  test('invalid hydrate values fail closed with code, loc, reason and fix', () => {
    const source = COUNTER_PAGE.replace(
      '<Counter start={3} />',
      '<Counter start={3} hydrate="eager" />',
    );
    let error: unknown;
    try {
      compilePage(source);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(CompiledElementError);
    const diagnostic = (error as CompiledElementError).diagnostics[0]!;
    expect(diagnostic.code).toBe(COMPONENT_JSX_DIAGNOSTIC.HYDRATE_INVALID);
    expect(diagnostic.reason).toContain('load');
    expect(diagnostic.fix).toContain('hydrate="load"');
    expect(diagnostic.loc).toMatchObject({ file: '/proj/app/routes/index.tsx', line: 4 });
  });

  test.each([
    ['function', '<Counter start={3} onChange={() => {}} />', 'function'],
    ['Map', '<Counter start={3} data={new Map()} />', 'Map'],
    ['Set', '<Counter start={3} data={new Set([1])} />', 'Set'],
    ['Symbol', '<Counter start={3} data={Symbol("id")} />', 'Symbol'],
    ['class instance', '<Counter start={3} data={new Date()} />', 'Date'],
  ])('non-serializable %s prop fails closed at the exact prop', (_label, jsx, _needle) => {
    const source = COUNTER_PAGE.replace('<Counter start={3} />', jsx);
    let error: unknown;
    try {
      compilePage(source);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(CompiledElementError);
    const diagnostic = (error as CompiledElementError).diagnostics[0]!;
    expect(diagnostic.code).toBe(COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP);
    expect(diagnostic.reason).toBeTruthy();
    expect(diagnostic.fix).toBeTruthy();
    expect(diagnostic.loc).toMatchObject({ file: '/proj/app/routes/index.tsx', line: 4 });
  });

  test('plain JSON object and array props are admitted', () => {
    const source = COUNTER_PAGE.replace(
      '<Counter start={3} />',
      '<Counter start={3} data={{ label: "a", items: [1, 2, true] }} />',
    );
    const result = compilePage(source)!;
    expect(result.code).toContain('__ssr("oe-counter"');
    expect(result.code).toContain('label: "a"');
  });

  test.each([
    ['__proto__', '<Counter __proto__={props.x} />', 'OEC9011'],
    ['constructor', '<Counter constructor={props.x} />', 'OEC9011'],
    ['prototype', '<Counter prototype={props.x} />', 'OEC9011'],
    ['srcdoc', '<Counter srcdoc={props.x} />', 'OEC9011'],
    ['innerHTML', '<Counter innerHTML={props.x} />', 'OEC9011'],
    ['onClick', '<Counter onClick={props.x} />', 'OEC9031'],
  ])('forbidden call-site prop %s fails closed at the prop', (_name, jsx, code) => {
    const source = `
import Counter from '../components/counter';
export default function HomePage(props: { x: string }) {
  return ${jsx};
}
`;
    let error: unknown;
    try {
      compilePage(source);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(CompiledElementError);
    const diagnostic = (error as CompiledElementError).diagnostics[0]!;
    expect(diagnostic.code).toBe(code);
    expect(diagnostic.reason).toBeTruthy();
    expect(diagnostic.fix).toBeTruthy();
    expect(diagnostic.loc).toMatchObject({ file: '/proj/app/routes/index.tsx', line: 4 });
  });

  test('destructured props contract reads the parameter type instead of unknown', () => {
    const source = `
export default function Counter({ count, onClick }: { count: number; onClick: () => void }) {
  return <button onClick={onClick}>{count}</button>;
}
`;
    const sourceFile = ts.createSourceFile(
      '/proj/app/components/counter.tsx',
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const fn = sourceFile.statements.find(ts.isFunctionDeclaration)!;
    const contract = analyzeComponentPropsContract(sourceFile, fn);
    expect(contract).toEqual({
      boundary: 'server-to-island',
      serializable: false,
      props: [
        { name: 'count', type: 'number', serializable: true, kind: 'primitive' },
        { name: 'onClick', type: '() => void', serializable: false, kind: 'function' },
      ],
    });
  });

  test('destructured props contract merges untyped binding elements after the parameter type', () => {
    const source = `
export default function Counter({ count, extra }: { count: number }) {
  return <p>{count}{extra}</p>;
}
`;
    const sourceFile = ts.createSourceFile(
      '/proj/app/components/counter.tsx',
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const fn = sourceFile.statements.find(ts.isFunctionDeclaration)!;
    const contract = analyzeComponentPropsContract(sourceFile, fn);
    expect(contract?.props).toEqual([
      { name: 'count', type: 'number', serializable: true, kind: 'primitive' },
      { name: 'extra', type: 'unknown', serializable: true, kind: 'expression' },
    ]);
  });

  test('reserved hydrate prop is found through a destructured parameter type', () => {
    const source = `
export default function Counter({ a, ...rest }: { a: number; hydrate: string }) {
  return <p>{a}{rest.hydrate}</p>;
}
`;
    const sourceFile = ts.createSourceFile(
      '/proj/app/components/counter.tsx',
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );
    const fn = sourceFile.statements.find(ts.isFunctionDeclaration)!;
    expect(findReservedHydratePropDeclaration(sourceFile, fn)).not.toBeNull();
    expect(
      reservedHydratePropDiagnostic(sourceFile, '/proj/app/components/counter.tsx', fn)?.code,
    ).toBe(COMPONENT_JSX_DIAGNOSTIC.RESERVED_HYDRATE_PROP);
  });

  test('reserved hydrate prop is reported for destructured binding with a typed rest prop', () => {
    const source = `
import { signal } from '@openelement/element';
export default function Bad({ a, ...rest }: { a: number; hydrate: string }) {
  const n = signal(0);
  return <button onClick={() => n.value++}>{a}{rest.hydrate}{n.value}</button>;
}
`;
    const liveness = analyzeModuleLiveness(source, COUNTER_FILE);
    expect(
      liveness.diagnostics.some(
        (diagnostic) => diagnostic.code === COMPONENT_JSX_DIAGNOSTIC.RESERVED_HYDRATE_PROP,
      ),
    ).toBe(true);
  });

  test('reserved hydrate prop declaration on a live component fails closed', () => {
    const source = `
import { signal } from '@openelement/element';
export default function Bad({ hydrate }: { hydrate: string }) {
  const n = signal(0);
  return <button onClick={() => n.value++}>{hydrate}{n.value}</button>;
}
`;
    const liveness = analyzeModuleLiveness(source, COUNTER_FILE);
    expect(liveness.diagnostics[0]).toMatchObject({
      code: COMPONENT_LIVENESS_DIAGNOSTIC.RESERVED_HYDRATE_PROP,
      severity: 'error',
      reason: expect.stringContaining('reserved'),
      fix: expect.stringContaining('hydrateMode'),
      loc: { file: COUNTER_FILE },
    });
    let error: unknown;
    try {
      compileGeneratedElementIfAdmitted(source, COUNTER_FILE, { site: { tag: 'oe-bad' } });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(CompiledElementError);
    expect((error as CompiledElementError).diagnostics[0]!.code).toBe(
      COMPONENT_JSX_DIAGNOSTIC.RESERVED_HYDRATE_PROP,
    );
    expect((error as CompiledElementError).diagnostics[0]!.loc).toMatchObject({
      file: COUNTER_FILE,
    });
  });

  test('call-site analyzer reports non-serializable props and valid hydrate facts', () => {
    const source = `
import Counter from '../components/counter';
export function Page() {
  return <Counter start={3} onChange={() => {}} hydrate="visible" />;
}
`;
    const analysis = analyzeComponentJsxCallSites(source, '/proj/app/routes/index.tsx', {
      boundary: 'server-to-island',
      resolveComponent: ({ specifier, imported }) =>
        specifier === '../components/counter' && imported === 'default'
          ? { tag: 'oe-counter', file: COUNTER_FILE, live: true }
          : undefined,
    });
    expect(analysis.diagnostics).toHaveLength(1);
    expect(analysis.diagnostics[0]).toMatchObject({
      code: COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP,
      loc: { line: 4 },
      fix: expect.any(String),
    });
    expect(analysis.callSites[0]).toMatchObject({
      component: 'Counter',
      tag: 'oe-counter',
      hydrate: 'visible',
    });
  });
});

describe('hand-written compiled island tag boundary', () => {
  test('a non-serializable prop on a hand-written island tag fails closed with OEC9055', () => {
    const source = `
export function Page() {
  return <my-counter start={3} onChange={() => {}} />;
}
`;
    let error: unknown;
    try {
      compileServerComponentModule(source, '/proj/app/routes/index.tsx', {
        compiledTags: ['my-counter'],
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(CompiledElementError);
    const diagnostic = (error as CompiledElementError).diagnostics[0]!;
    expect(diagnostic.code).toBe(COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP);
    expect(diagnostic.reason).toContain('onChange');
    expect(diagnostic.fix).toBeTruthy();
    expect(diagnostic.loc).toMatchObject({ file: '/proj/app/routes/index.tsx', line: 3 });
  });

  test('a serializable plain object prop on a hand-written island tag is admitted', () => {
    const result = compileServerComponentModule(
      `export function Page() { return <my-counter data={{ a: 1, b: [2, 3] }} />; }`,
      '/proj/app/routes/index.tsx',
      { compiledTags: ['my-counter'] },
    )!;
    expect(result.code).toContain('__ssr("my-counter"');
    expect(result.code).toContain('data');
  });
});

describe('live-to-live component composition', () => {
  const PARENT_SOURCE = `
import { signal } from '@openelement/element';
import { Child } from './child';
export default function Parent() {
  const count = signal(0);
  return <Child label="x" value={count} onPick={() => { count.value += 1; }} />;
}
`;
  const CHILD_SOURCE = `
import { signal } from '@openelement/element';
export function Child(props: { label?: string; value?: { value: number }; onPick?: () => void }) {
  const local = signal(1);
  return <button onClick={() => props.onPick?.()}>{props.label}{local.value}</button>;
}
`;

  test('callbacks, objects and Signals are admitted on the live-to-live boundary', () => {
    const child = compileGeneratedRecipeModuleIfAdmitted(
      CHILD_SOURCE,
      '/proj/app/components/child.tsx',
      {
        recipeModule: { components: ['Child'] },
        ...IN_BUILD_RECIPE_MODULE_OPTIONS,
      },
    );
    expect(child).not.toBeNull();
    const resolver: GeneratedComponentModuleResolver = (specifier) =>
      specifier === './child'
        ? { moduleId: 'app/components/child.tsx', components: ['Child'], live: true }
        : null;
    const parent = compileGeneratedElementCrossModuleIfAdmitted(
      PARENT_SOURCE,
      '/proj/app/components/parent.tsx',
      { site: { tag: 'oe-parent' }, componentModules: resolver },
    );
    expect(parent).not.toBeNull();
    expect(parent!.code).toContain('__oe_component_Child');
    expect(parent!.code).toContain('onPick');
    expect(parent!.code).toContain('value');
  });

  test('the same props shape still fails closed on the server boundary', () => {
    const page = `
import { Child } from '../components/child';
export default function Page() {
  const count = { value: 0 };
  return <Child label="x" value={count} onPick={() => {}} />;
}
`;
    const analysis = analyzeComponentJsxCallSites(page, '/proj/app/routes/index.tsx', {
      boundary: 'server-to-island',
      resolveComponent: ({ imported }) =>
        imported === 'Child'
          ? { tag: 'oe-child', file: '/proj/app/components/child.tsx', live: true }
          : undefined,
    });
    expect(
      analysis.diagnostics.some((d) => d.code === COMPONENT_JSX_DIAGNOSTIC.NON_SERIALIZABLE_PROP),
    ).toBe(true);
  });
});
