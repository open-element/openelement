/**
 * ADR-0207 (B4-02b): zero-sidecar automatic liveness, native DSD roots,
 * sidecar deprecation, and the `useFormInternals()` intrinsic.
 */
import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  analyzeModuleLiveness,
  collectSideEffectCssImports,
  COMPONENT_LIVENESS_DIAGNOSTIC,
} from '../../src/internal/compiler/semantic-core/component-liveness.ts';
import { parseTsxSourceFile } from '../../src/internal/compiler/semantic-core/parse-module.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import type { GeneratedElementSite } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const FILE = '/proj/app/components/counter.tsx';
const SITE: GeneratedElementSite = { tag: 'counter-page' };

function compileError(source: string): CompiledElementError {
  try {
    compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
  } catch (error) {
    if (error instanceof CompiledElementError) return error;
    throw error;
  }
  throw new Error('expected the generated element lane to fail closed');
}

describe('zero-sidecar automatic liveness inference', () => {
  test('a default component using a reactive primitive compiles without a sidecar', () => {
    const source = `
import { signal } from '@openelement/element';
export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.diagnostics).toEqual([]);
    expect(liveness.warnings).toEqual([]);
    expect(liveness.components).toHaveLength(1);
    expect(liveness.components[0]).toMatchObject({
      name: 'Counter',
      exportName: 'default',
      liveness: 'live',
      rootMode: 'light',
      defaultHydrate: 'load',
      sidecar: false,
    });
    expect(liveness.components[0]!.reason).toContain('signal()');
    expect(liveness.components[0]!.triggerLoc).toMatchObject({ file: FILE, line: 4 });

    const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
    expect(compiled).not.toBeNull();
    expect(compiled!.code).toContain('export default __oeCounterElement;');
    expect(compiled!.code).toContain('export const __oeElementTag = "counter-page";');
    expect(compiled!.liveness).toMatchObject({ liveness: 'live', rootMode: 'light' });
  });

  test('a named export function component compiles as the live root', () => {
    const source = `
import { signal } from '@openelement/element';
export function CounterPanel() {
  const count = signal(0);
  return <output onClick={() => count.value++}>{count.value}</output>;
}
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.components[0]).toMatchObject({
      name: 'CounterPanel',
      exportName: 'CounterPanel',
      liveness: 'live',
    });
    const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
    expect(compiled).not.toBeNull();
    expect(compiled!.component).toBe('CounterPanel');
    expect(compiled!.code).toContain('export default __oeCounterPanelElement;');
  });

  test('a component with no live trigger stays static and is declined by the live lane', () => {
    const source = `
export default function StaticCard({ title }: { title: string }) {
  return <article><h2>{title}</h2></article>;
}
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.components[0]).toMatchObject({
      liveness: 'static',
      rootMode: 'light',
      defaultHydrate: 'load',
    });
    expect(compileGeneratedElementIfAdmitted(source, FILE, { site: SITE })).toBeNull();
  });

  test('transitive composition of an imported live component is a live trigger', () => {
    const source = `
import { Child } from './child';
export default function Parent() {
  return <Child />;
}
`;
    const staticAnalysis = analyzeModuleLiveness(source, FILE);
    expect(staticAnalysis.components[0]!.liveness).toBe('static');
    const liveAnalysis = analyzeModuleLiveness(source, FILE, {
      isImportedComponentLive: (specifier, imported) =>
        specifier === './child' && imported === 'Child' ? true : undefined,
    });
    expect(liveAnalysis.components[0]).toMatchObject({
      liveness: 'live',
      reason: expect.stringContaining("composes live imported component 'Child'"),
      triggerLoc: { file: FILE, line: 4 },
    });
  });

  test('an unknown JSX spread on an intrinsic element fails closed with a located diagnostic', () => {
    const source = `
export default function SpreadCard() {
  const unknownProps = getProps();
  return <div {...unknownProps}>x</div>;
}
declare function getProps(): Record<string, unknown>;
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.diagnostics).toHaveLength(1);
    expect(liveness.diagnostics[0]).toMatchObject({
      code: COMPONENT_LIVENESS_DIAGNOSTIC.UNPROVABLE,
      severity: 'error',
      line: 4,
    });
    expect(liveness.diagnostics[0]!.reason).toContain('unknown key set');
    expect(liveness.diagnostics[0]!.fix).toContain('props');
    expect(liveness.diagnostics[0]!.loc).toMatchObject({ file: FILE, line: 4 });
    const error = compileError(source);
    expect(error.diagnostics[0]).toMatchObject({
      code: COMPONENT_LIVENESS_DIAGNOSTIC.UNPROVABLE,
      reason: expect.stringContaining('unknown key set'),
      fix: expect.any(String),
      loc: { file: FILE, line: 4 },
    });
  });

  test('an existing sidecar still compiles and reports a structured deprecation warning', () => {
    const source = `
export const openElement = { root: 'light', hydrate: 'idle' };
export default function LegacyCard() {
  return <p>legacy</p>;
}
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.warnings).toHaveLength(1);
    expect(liveness.warnings[0]).toMatchObject({
      code: COMPONENT_LIVENESS_DIAGNOSTIC.SIDECAR_DEPRECATED,
      severity: 'warning',
      loc: { file: FILE, line: 2 },
    });
    expect(liveness.warnings[0]!.message).toContain('ADR-0207');
    expect(liveness.warnings[0]!.fix).toContain('codemod');
    const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
    expect(compiled).not.toBeNull();
    expect(compiled!.liveness).toMatchObject({
      liveness: 'static',
      sidecar: true,
      defaultHydrate: 'idle',
    });
    expect(compiled!.deprecationWarnings?.[0]).toMatchObject({
      code: COMPONENT_LIVENESS_DIAGNOSTIC.SIDECAR_DEPRECATED,
      severity: 'warning',
    });
  });
});

describe('native <template shadowrootmode> root', () => {
  test('an open root lowers its children and forwards DSD attributes', () => {
    const source = `
import { signal } from '@openelement/element';
export default function HeroIsland({ lang = 'en' }: { lang?: string }) {
  const name = signal('my-app');
  return (
    <template shadowrootmode="open" shadowrootdelegatesfocus shadowrootclonable shadowrootserializable>
      <p id="shadow-content">{name.value}</p>
    </template>
  );
}
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.components[0]).toMatchObject({
      liveness: 'live',
      rootMode: 'shadow-open',
      dsd: { delegatesFocus: true, clonable: true, serializable: true },
    });
    const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
    expect(compiled).not.toBeNull();
    expect(compiled!.code).toContain('root: "shadow-open",');
    expect(compiled!.code).toContain('delegatesFocus: true,');
    expect(compiled!.code).toContain('clonable: true,');
    expect(compiled!.code).toContain('serializable: true,');
    // The authored wrapper is lowered away: its children are the content.
    expect(compiled!.code).not.toContain('<template');
    expect(compiled!.code).not.toContain('shadowrootmode');
    expect(compiled!.code).toContain('shadow-content');
  });

  test('a closed root maps to shadow-closed and an ordinary template stays ordinary', () => {
    const closedSource = `
export default function ClosedCard() {
  return <template shadowrootmode="closed"><span>secret</span></template>;
}
`;
    const closed = compileGeneratedElementIfAdmitted(closedSource, FILE, { site: SITE });
    expect(closed).not.toBeNull();
    expect(closed!.code).toContain('root: "shadow-closed"');

    const ordinarySource = `
import { signal } from '@openelement/element';
export default function TemplateCard() {
  const name = signal('x');
  return <div><template id="ordinary"><span>static</span></template><p>{name.value}</p></div>;
}
`;
    const ordinary = compileGeneratedElementIfAdmitted(ordinarySource, FILE, { site: SITE });
    expect(ordinary).not.toBeNull();
    expect(ordinary!.liveness?.rootMode).toBe('light');
    expect(ordinary!.code).not.toContain('root: "shadow-open"');
  });

  test('a side-effect CSS import on a shadow component attaches to the shadow root', () => {
    const source = `
import { signal } from '@openelement/element';
import './hero.css';
export default function HeroIsland() {
  const name = signal('x');
  return <template shadowrootmode="open"><p>{name.value}</p></template>;
}
`;
    const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
    expect(compiled).not.toBeNull();
    expect(compiled!.code).toContain('from "./hero.css?inline"');
    expect(compiled!.code).toContain('inlineStyles: [__oeInlineStyle0]');
    expect(compiled!.liveness?.rootMode).toBe('shadow-open');
    expect(compiled!.code).toContain('root: "open",');
  });

  test('collectSideEffectCssImports admits empty-clause and queried CSS imports only', () => {
    const sourceFile = parseTsxSourceFile(
      `
import './plain.css';
import {} from './empty.css';
import './queried.css?theme=dark';
import './raw.css?raw';
import './script.js';
import value from './module.css';
export default function Card() { return <p>{value}</p>; }
`,
      '/proj/app/components/card.tsx',
    );
    expect(collectSideEffectCssImports(sourceFile)).toEqual([
      './plain.css',
      './empty.css',
      './queried.css?theme=dark',
    ]);
  });

  test('an invalid root shadowrootmode fails closed with code, loc, reason and fix', () => {
    const source = `
export default function BadDsd() {
  return <template shadowrootmode="other"><p>x</p></template>;
}
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.diagnostics[0]).toMatchObject({
      code: COMPONENT_LIVENESS_DIAGNOSTIC.DSD_ROOT_INVALID,
      severity: 'error',
      loc: { file: FILE, line: 3 },
      reason: expect.stringContaining('shadowrootmode'),
      fix: expect.stringContaining('shadowrootmode="open"'),
    });
    const error = compileError(source);
    expect(error.diagnostics[0]).toMatchObject({
      code: COMPONENT_LIVENESS_DIAGNOSTIC.DSD_ROOT_INVALID,
      reason: expect.any(String),
      fix: expect.any(String),
      loc: { file: FILE, line: 3 },
    });
  });
});

describe('useFormInternals() intrinsic', () => {
  test('marks the component live and form-associated without a sidecar', () => {
    const source = `
import { signal, useFormInternals } from '@openelement/element';
export default function Stepper() {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => {
        qty.value++;
        internals.setFormValue(String(qty.value));
      }}>{qty.value}</button>
    </template>
  );
}
`;
    const liveness = analyzeModuleLiveness(source, FILE);
    expect(liveness.components[0]).toMatchObject({
      liveness: 'live',
      formAssociated: true,
      rootMode: 'shadow-open',
    });
    expect(liveness.components[0]!.reason).toContain('useFormInternals()');
    const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
    expect(compiled).not.toBeNull();
    expect(compiled!.code).toContain('formAssociated: true,');
    expect(compiled!.code).toContain('form: __oe_formFeature');
    expect(compiled!.code).toContain('internals: __oe_internalsFeature');
    expect(compiled!.code).toContain('__oe_formInternalsFeature');
    expect(compiled!.code).toContain('Object.defineProperty(record, "__oe_internals"');
    expect(compiled!.code).toContain('const internals = __oe_host.__oe_internals;');
  });
});
