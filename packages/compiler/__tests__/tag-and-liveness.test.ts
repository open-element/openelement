import { describe, expect, test } from 'vitest';
import { OpenElementError } from '@openelement/protocol/errors';
import {
  analyzeModule,
  compileComponent,
  deriveComponentTag,
  detectTagCollisions,
  kebabCaseComponentName,
} from '../src/index.ts';

const ELEMENT_IMPORT =
  "import { computed, effect, onConnect, onDispose, ref, signal, useContext, useFormInternals } from '@openelement/element';\n";

describe('deterministic component tags', () => {
  test('derives kebab-case tags with canonical oe- prefix only when needed', () => {
    expect(deriveComponentTag('my-counter.tsx')).toBe('my-counter');
    expect(deriveComponentTag('Counter.tsx')).toBe('oe-counter');
    expect(deriveComponentTag('MyCounter.tsx')).toBe('my-counter');
    expect(deriveComponentTag('app/components/card/index.tsx')).toBe('oe-card');
    expect(deriveComponentTag('app/components/my-counter.tsx')).toBe('my-counter');
    expect(deriveComponentTag('123-card.tsx')).toBe('oe-123-card');
    expect(deriveComponentTag('123.tsx')).toBe('oe-123');
    expect(deriveComponentTag('card/index.tsx')).toBe('oe-card');
    expect(deriveComponentTag('---card---.tsx')).toBe('oe-card');
  });

  test('kebabCaseComponentName converts component identifiers linearly', () => {
    expect(kebabCaseComponentName('MyCounter')).toBe('my-counter');
    expect(kebabCaseComponentName('Counter')).toBe('counter');
    expect(kebabCaseComponentName('HTTPStatusCard')).toBe('http-status-card');
    expect(kebabCaseComponentName('card')).toBe('card');
  });

  test('detectTagCollisions returns OEC9056 diagnostics naming both files', () => {
    const diagnostics = detectTagCollisions([
      { tag: 'oe-counter', file: 'app/components/a/counter.tsx' },
      { tag: 'oe-counter', file: 'app/components/b/counter.tsx' },
      { tag: 'my-counter', file: 'app/components/my-counter.tsx' },
    ]);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]!.code).toBe('OEC9056');
    expect(diagnostics[0]!.severity).toBe('error');
    expect(diagnostics[0]!.message).toContain('app/components/a/counter.tsx');
    expect(diagnostics[0]!.message).toContain('app/components/b/counter.tsx');
    expect(diagnostics[0]!.message).toContain('oe-counter');
    expect(diagnostics[0]!.fix).toBeTruthy();
  });
});

describe('automatic liveness classification', () => {
  test('elements primitives and event handlers mark a component live', () => {
    const source = `${ELEMENT_IMPORT}
export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  const inc = ref<HTMLButtonElement>();
  const doubled = computed(() => count.value * 2);
  effect(() => {});
  onConnect(() => {});
  onDispose(() => {});
  return <button ref={inc} type="button" onClick={() => count.value++}>{doubled.value}</button>;
}`;
    const analysis = analyzeModule(source, 'app/components/counter.tsx');
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.components).toHaveLength(1);
    const component = analysis.components[0]!;
    expect(component.liveness).toBe('live');
    expect(component.liveReasons).toEqual(
      expect.arrayContaining(['signal()', 'ref()', 'computed()', 'onClick event handler']),
    );
    expect(component.tag).toBe('oe-counter');
    expect(component.rootMode).toBe('light');
    expect(component.props).toEqual([
      { name: 'start', type: 'number', optional: true, defaultValueCode: '0' },
    ]);
  });

  test('useFormInternals marks the component form associated', () => {
    const source = `${ELEMENT_IMPORT}
export default function Field() {
  const internals = useFormInternals();
  const value = signal('');
  effect(() => internals.setFormValue(value.value));
  return <input value={value.value} onInput={(event) => { value.value = (event.target as HTMLInputElement).value; }} />;
}`;
    const analysis = analyzeModule(source, 'app/components/field.tsx');
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.components[0]!.liveness).toBe('live');
    expect(analysis.components[0]!.formAssociated).toBe(true);
  });

  test('a pure server component stays static with zero client runtime triggers', () => {
    const source = `export default function Card({ title }: { title: string }) {
  return <article><h2>{title}</h2></article>;
}`;
    const analysis = analyzeModule(source, 'app/components/card.tsx');
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.components[0]!.liveness).toBe('static');
    expect(analysis.components[0]!.formAssociated).toBe(false);
    const compiled = compileComponent(source, { filePath: 'app/components/card.tsx' });
    expect(compiled.liveness).toBe('static');
    expect(compiled.clientCode).not.toContain('defineIsland');
    expect(compiled.clientCode).not.toContain('@openelement/element/runtime');
  });

  test('context consumers are classified live', () => {
    const source = `import { createContext, useContext } from '@openelement/element';
const Theme = createContext('theme', 'light');
export default function Reader() {
  const theme = useContext(Theme);
  return <output>{theme.value}</output>;
}`;
    const analysis = analyzeModule(source, 'app/components/reader.tsx');
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.components[0]!.liveness).toBe('live');
  });
});

describe('native declarative shadow DOM detection', () => {
  test('detects open and closed roots plus delegates focus', () => {
    const source = `import { signal } from '@openelement/element';
export default function Shadow({ name = 'x' }: { name?: string }) {
  const count = signal(0);
  return (
    <template shadowrootmode="open" shadowrootdelegatesfocus>
      <slot name="icon"></slot>
      <slot></slot>
      <button type="button" onClick={() => count.value++}>{count.value}: {name}</button>
    </template>
  );
}`;
    const analysis = analyzeModule(source, 'app/components/shadow.tsx');
    expect(analysis.diagnostics).toEqual([]);
    const component = analysis.components[0]!;
    expect(component.rootMode).toBe('shadow');
    expect(component.shadowDelegatesFocus).toBe(true);
    expect(component.slots).toEqual(['icon', 'default']);
    expect(component.cssImports).toEqual([]);

    const closed = analyzeModule(
      source.replace('shadowrootmode="open"', 'shadowrootmode="closed"'),
      'app/components/closed.tsx',
    );
    expect(closed.components[0]!.rootMode).toBe('closed');
  });

  test('rejects dynamic or invalid shadowrootmode with OEC9052', () => {
    const dynamic = `import { signal } from '@openelement/element';
export default function Dynamic({ mode }: { mode: string }) {
  const count = signal(0);
  return <template shadowrootmode={mode}><button onClick={() => count.value++}>{count.value}</button></template>;
}`;
    const analysis = analyzeModule(dynamic, 'app/components/dynamic.tsx');
    const diagnostic = analysis.diagnostics.find((item) => item.code === 'OEC9052');
    expect(diagnostic).toBeDefined();
    expect(diagnostic!.severity).toBe('error');
    expect(diagnostic!.loc?.line).toBe(4);
    expect(diagnostic!.reason).toBeTruthy();
    expect(diagnostic!.fix).toContain('shadowrootmode="open"');

    const invalid = dynamic.replace('shadowrootmode={mode}', 'shadowrootmode="sideways"');
    expect(
      analyzeModule(invalid, 'app/components/invalid.tsx').diagnostics.some(
        (item) => item.code === 'OEC9052',
      ),
    ).toBe(true);

    let thrown: unknown;
    try {
      compileComponent(dynamic, { filePath: 'app/components/dynamic.tsx' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OpenElementError);
    expect((thrown as OpenElementError).code).toBe('OEC9052');
  });
});

describe('legacy sidecars and tiered globals', () => {
  test('rejects export const openElement with OEC9051', () => {
    const source = `export const openElement = { root: 'light' };
export default function Legacy() {
  return <p>legacy</p>;
}`;
    const analysis = analyzeModule(source, 'app/components/legacy.tsx');
    const diagnostic = analysis.diagnostics.find((item) => item.code === 'OEC9051');
    expect(diagnostic).toBeDefined();
    expect(diagnostic!.severity).toBe('error');
    expect(diagnostic!.reason).toContain('sidecar');
    expect(diagnostic!.fix).toContain('import "./x.css"');
    expect(diagnostic!.fix).toContain('<template shadowrootmode="open">');
    let thrown: unknown;
    try {
      compileComponent(source, { filePath: 'app/components/legacy.tsx' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(OpenElementError);
    expect((thrown as OpenElementError).code).toBe('OEC9051');
  });

  test('standard globals are allowed in SSR bodies', () => {
    const source = `import { signal } from '@openelement/element';
export default function Standard() {
  const count = signal(0);
  const copied = structuredClone({ at: new Date(0).toISOString(), n: Math.max(1, Number('2')) });
  const url = new URL('https://example.test/a');
  return <p title={url.pathname} onClick={() => { count.value = JSON.parse(JSON.stringify(copied)).n; }}>
    {String(parseInt('4', 10)) + encodeURIComponent('x')}: {count.value}
  </p>;
}`;
    const analysis = analyzeModule(source, 'app/components/standard.tsx');
    expect(analysis.diagnostics).toEqual([]);
  });

  test('browser DOM globals fail closed with OEC9043 in top-level SSR bodies', () => {
    const source = `import { signal } from '@openelement/element';
export default function Probe() {
  const count = signal(document.title.length);
  return <p>{window.innerWidth}: {matchMedia('(min-width: 10px)').matches ? count.value : 0}</p>;
}`;
    const analysis = analyzeModule(source, 'app/components/probe.tsx');
    const diagnostics = analysis.diagnostics.filter((item) => item.code === 'OEC9043');
    expect(diagnostics.length).toBeGreaterThanOrEqual(3);
    for (const diagnostic of diagnostics) {
      expect(diagnostic.severity).toBe('error');
      expect(diagnostic.loc?.file).toBe('app/components/probe.tsx');
      expect(diagnostic.reason).toBeTruthy();
      expect(diagnostic.fix).toContain('effect(() => ...)');
      expect(diagnostic.fix).toContain('hydrate="only"');
    }
  });

  test('browser DOM globals are allowed in effect, lifecycle hooks, event handlers and clientOnly modules', () => {
    const source = `import { effect, onConnect, onDispose, signal } from '@openelement/element';
export default function TimerView() {
  const count = signal(0);
  effect(() => {
    const sync = () => { count.value = document.hidden ? 0 : window.innerWidth; };
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  });
  onConnect(() => {
    localStorage.setItem('seen', String(navigator.userAgent.length));
  });
  onDispose(() => clearInterval(1));
  return <button type="button" onClick={() => { document.title = String(matchMedia('(prefers-reduced-motion: reduce)').matches); }}>{count.value}</button>;
}`;
    const analysis = analyzeModule(source, 'app/components/timer.tsx');
    expect(analysis.diagnostics).toEqual([]);

    const topLevel = `import { signal } from '@openelement/element';
export default function ClientOnly() {
  const width = signal(window.innerWidth);
  return <p onClick={() => { document.title = 'x'; }}>{width.value}</p>;
}`;
    expect(
      analyzeModule(topLevel, 'app/components/client.tsx').diagnostics.some(
        (item) => item.code === 'OEC9043',
      ),
    ).toBe(true);
    expect(
      analyzeModule(topLevel, 'app/components/client.tsx', { clientOnly: true }).diagnostics,
    ).toEqual([]);
  });

  test('local helper functions used only by event handlers admit DOM globals', () => {
    const source = `import { signal } from '@openelement/element';
export default function Helper() {
  const count = signal(0);
  const handleClick = () => {
    document.title = String(window.innerWidth);
    count.value++;
  };
  return <button type="button" onClick={handleClick}>{count.value}</button>;
}`;
    const analysis = analyzeModule(source, 'app/components/helper.tsx');
    expect(analysis.diagnostics).toEqual([]);
    expect(analysis.components[0]!.liveness).toBe('live');
  });
});

describe('side-effect CSS imports and props metadata', () => {
  test('collects side-effect CSS imports on tsx live components and ignores ts modules', () => {
    const tsx = `import { signal } from '@openelement/element';
import './counter.css';
export default function Counter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}`;
    const tsxAnalysis = analyzeModule(tsx, 'app/components/counter.tsx');
    expect(tsxAnalysis.cssImports).toEqual(['./counter.css']);
    expect(tsxAnalysis.components[0]!.cssImports).toEqual(['./counter.css']);
    expect(tsxAnalysis.components[0]!.liveness).toBe('live');

    const plainTs = `import './native.css';
export function defineNative() { return customElements; }`;
    const tsAnalysis = analyzeModule(plainTs, 'app/components/native.ts');
    expect(tsAnalysis.cssImports).toEqual([]);
    expect(tsAnalysis.components).toEqual([]);
  });

  test('extracts props from destructured and typed parameters plus imports and events', () => {
    const source = `import { emit, signal } from '@openelement/element';
import MyCounter from '../components/my-counter';
interface Props {
  count?: number;
  label: string;
}
export default function Panel(props: Props) {
  const value = signal(0);
  return <div onClick={() => { emit('change', value.value); }}>
    {props.label}: {props.count ?? 0}
    <MyCounter />
  </div>;
}`;
    const analysis = analyzeModule(source, 'app/components/panel.tsx');
    expect(analysis.diagnostics).toEqual([]);
    const component = analysis.components[0]!;
    expect(component.props).toEqual([
      { name: 'count', type: 'number', optional: true, defaultValueCode: undefined },
      { name: 'label', type: 'string', optional: false, defaultValueCode: undefined },
    ]);
    expect(component.events).toEqual(['change']);
    const importBinding = analysis.componentImports.find(
      (binding) => binding.localName === 'MyCounter',
    );
    expect(importBinding).toMatchObject({
      localName: 'MyCounter',
      importedName: 'default',
      source: '../components/my-counter',
      kind: 'default',
    });
  });
});

describe('compiler security regressions', () => {
  test('refuses srcdoc and lowercase event handler attributes at compile time', () => {
    for (const attr of [
      'srcdoc="<p>raw</p>"',
      'srcdoc={value}',
      'onclick="alert(1)"',
      'onerror={(event) => console.log(event)}',
    ]) {
      const source = `export default function Unsafe({ value }: { value?: string }) {
  return <div ${attr}>x</div>;
}`;
      let caught: unknown;
      try {
        compileComponent(source, { filePath: 'app/components/unsafe.tsx' });
      } catch (error) {
        caught = error;
      }
      expect(caught, attr).toBeInstanceOf(OpenElementError);
      expect((caught as OpenElementError).code, attr).toBe('OE_UNSAFE_ATTR_NAME');
    }
  });

  test('rejects static computed prototype keys such as ["__proto__"]', () => {
    const source = `export default function Spread() {
  return <div {...{ ['__proto__']: { polluted: true } }} />;
}`;
    let caught: unknown;
    try {
      compileComponent(source, { filePath: 'app/components/spread.tsx' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OpenElementError);
    expect((caught as OpenElementError).code).toBe('OEC9011');
  });

  test('rejects invalid explicit defineElement tag string literals', () => {
    const source = `import { defineElement, signal } from '@openelement/element';
const Widget = () => {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
};
export default defineElement(Widget, { tag: 'Bad Tag' });`;
    const analysis = analyzeModule(source, 'app/components/widget.tsx');
    expect(
      analysis.diagnostics.some(
        (diagnostic) =>
          diagnostic.severity === 'error' &&
          diagnostic.code === 'OEC9056' &&
          diagnostic.message.includes('Bad Tag'),
      ),
    ).toBe(true);
    let caught: unknown;
    try {
      compileComponent(source, { filePath: 'app/components/widget.tsx' });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OpenElementError);
    expect((caught as OpenElementError).code).toBe('OEC9056');
  });
});
