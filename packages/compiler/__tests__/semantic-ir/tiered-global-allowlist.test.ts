/**
 * ADR-0207 §7 — the canonical tiered standard global allowlist.
 *
 * Tier 1 (ECMAScript + WinterCG) is universal; Tier 2 (browser/DOM) is admitted
 * only inside client-only scopes and fails closed with a located diagnostic
 * everywhere SSR executes.
 */

import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import {
  BROWSER_DOM_GLOBALS,
  BUILTIN_GLOBALS,
} from '../../src/internal/compiler/semantic-core/builtin-globals.ts';
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { isClientOnlyModule } from '../../src/internal/compiler/semantic-core/module-analysis.ts';
import { resolveModule } from '../../src/internal/compiler/semantic-core/scope-resolution.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import type { CompiledGeneratedElement } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { readIslandMetadata } from '../../src/internal/compiler/semantic-ir/generated-element/site.ts';

const FILE = '/proj/src/islands/tiered-global-probe.tsx';
const SITE = { tag: 'x-tiered-global-probe' };

const ELEMENT_IMPORT =
  "import { computed, effect, onConnect, onDispose, onError, onPropertyChange, ref, signal } from '@openelement/element';";

const TIER1 = [
  'Math',
  'Number',
  'String',
  'Boolean',
  'BigInt',
  'Array',
  'Object',
  'JSON',
  'Intl',
  'Date',
  'RegExp',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'Promise',
  'Symbol',
  'Error',
  'TypeError',
  'RangeError',
  'URL',
  'URLSearchParams',
  'TextEncoder',
  'TextDecoder',
  'AbortController',
  'AbortSignal',
  'Headers',
  'Request',
  'Response',
  'FormData',
  'crypto',
  'structuredClone',
  'console',
  'isNaN',
  'isFinite',
  'parseInt',
  'parseFloat',
  'encodeURIComponent',
  'decodeURIComponent',
  'atob',
  'btoa',
  'fetch',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'Blob',
  'File',
  'EventTarget',
  'DOMException',
] as const;

const TIER2 = [
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'performance',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'queueMicrotask',
  'customElements',
  'CustomEvent',
  'Event',
  'HTMLElement',
  'Element',
  'Node',
  'ResizeObserver',
  'IntersectionObserver',
  'MutationObserver',
  'matchMedia',
  'getComputedStyle',
] as const;

function source(body: string, sidecar = "export const openElement = { root: 'light' };"): string {
  return `${ELEMENT_IMPORT}
${sidecar}
export default function Probe(props: { value: string }) {
${body}
}
`;
}

function compile(body: string, sidecar?: string): CompiledGeneratedElement {
  const compiled = compileGeneratedElementIfAdmitted(source(body, sidecar), FILE, { site: SITE });
  expect(compiled, 'the component must be admitted').not.toBeNull();
  return compiled!;
}

function compileError(sourceText: string): CompiledElementError {
  try {
    compileGeneratedElementIfAdmitted(sourceText, FILE, { site: SITE });
  } catch (error) {
    if (error instanceof CompiledElementError) return error;
    throw error;
  }
  throw new Error('the compile was expected to fail closed');
}

function bodyError(body: string, sidecar?: string): ElementCompilerDiagnostic {
  const error = compileError(source(body, sidecar));
  const diagnostic = error.diagnostics.find((candidate) =>
    candidate.message.includes('OEIR_BROWSER_GLOBAL_IN_SSR'),
  );
  expect(
    diagnostic,
    `expected the Tier 2 diagnostic; got [${error.diagnostics.map((item) => item.message).join('; ')}]`,
  ).toBeDefined();
  return diagnostic!;
}

describe('canonical two-tier allowlist (P6)', () => {
  test('Tier 1 contains the ADR-0207 ECMAScript and WinterCG globals', () => {
    for (const name of TIER1) expect(BUILTIN_GLOBALS.has(name), name).toBe(true);
  });

  test('Tier 2 is exactly the ADR-0207 browser/DOM list and disjoint from Tier 1', () => {
    expect([...BROWSER_DOM_GLOBALS].sort()).toEqual([...TIER2].sort());
    for (const name of TIER2) expect(BUILTIN_GLOBALS.has(name), name).toBe(false);
    expect([...BUILTIN_GLOBALS].some((name) => BROWSER_DOM_GLOBALS.has(name))).toBe(false);
  });
});

describe('Tier 1 universal globals are admitted directly in SSR setup, computed and render', () => {
  test('Math, Number, URL, Intl, structuredClone and globalThis work without prefixes', () => {
    const compiled = compile(`
  const rounded = Math.min(10, Number(props.value));
  const label = new Intl.NumberFormat('en-US').format(rounded);
  const url = new URL('https://example.test/path?q=' + encodeURIComponent(props.value));
  const copy = structuredClone({ label, href: url.href });
  const sum = computed(() => Math.max(copy.label.length, copy.href.length));
  return <p title={url.pathname}>{JSON.stringify(copy)}{sum.value}</p>;
`);
    expect(compiled.code).toMatch(/Math\s*\.\s*min/);
    expect(compiled.code).toMatch(/new\s+Intl\s*\.\s*NumberFormat/);
    expect(compiled.code).toMatch(/new\s+URL\s*\(/);
    expect(compiled.code).toContain('structuredClone');
    expect(compiled.code).not.toContain('globalThis.Math');
  });

  test('a Tier 1 global in a computed callback and event handler resolves directly', () => {
    const compiled = compile(`
  const n = signal(1);
  const doubled = computed(() => Number(n.value) * 2);
  return <button onClick={() => (n.value = Math.floor(parseFloat(props.value)))}>{doubled.value}</button>;
`);
    expect(compiled.code).toMatch(/Number\s*\(\s*n\s*\.\s*value\s*\)/);
    expect(compiled.code).toMatch(/Math\s*\.\s*floor/);
    expect(compiled.code).toContain('parseFloat');
  });
});

describe('Tier 2 browser/DOM globals are admitted in client-only scopes', () => {
  test('JSX event handlers admit document, window, localStorage, setInterval and CustomEvent', () => {
    const compiled = compile(`
  return (
    <button
      onClick={() => {
        document.title = String(window.innerWidth);
        localStorage.setItem('seen', navigator.userAgent);
        setInterval(() => clearInterval(1), 10);
        window.dispatchEvent(new CustomEvent('tier2'));
      }}
    >
      {props.value}
    </button>
  );
`);
    expect(compiled.code).toMatch(/document\s*\.\s*title/);
    expect(compiled.code).toMatch(/window\s*\.\s*innerWidth/);
    expect(compiled.code).toMatch(/localStorage\s*\.\s*setItem/);
    expect(compiled.code).toMatch(/new\s+CustomEvent\s*\(/);
  });

  test('a component-local helper used only as a JSX event handler is client-only', () => {
    const compiled = compile(`
  const onClick = () => {
    document.title = String(performance.now());
    history.replaceState(null, '');
  };
  return <button onClick={onClick}>{props.value}</button>;
`);
    expect(compiled.code).toMatch(/document\s*\.\s*title/);
    expect(compiled.code).toMatch(/performance\s*\.\s*now\s*\(\s*\)/);
  });

  test('top-level effect and nested effect inside onConnect admit Tier 2', () => {
    const topLevel = compile(`
  effect(() => {
    const id = setInterval(() => {
      document.title = String(window.innerWidth);
    }, 100);
    return () => clearInterval(id);
  });
  return <p>{props.value}</p>;
`);
    expect(topLevel.code).toContain('setInterval');
    expect(topLevel.code).toMatch(/document\s*\.\s*title/);

    const nested = compile(`
  onConnect(() => {
    effect(() => {
      const observer = new MutationObserver(() => {
        window.dispatchEvent(new CustomEvent('changed'));
      });
      observer.observe(document.body, { childList: true });
      return () => observer.disconnect();
    });
    document.documentElement.dataset.connected = 'true';
  });
  return <p>{props.value}</p>;
`);
    expect(nested.code).toContain('MutationObserver');
    expect(nested.code).toMatch(/document\s*\.\s*body/);
    expect(nested.code).toContain('CustomEvent');
  });

  test('onConnect, onDispose, onError, onPropertyChange and ref callbacks admit Tier 2', () => {
    const compiled = compile(`
  const field = ref((element) => {
    if (element) document.title = element.id;
  });
  onConnect(() => { window.addEventListener('resize', () => {}); });
  onDispose(() => { sessionStorage.removeItem('x'); clearInterval(1); });
  onError(() => { console.error(location.href); });
  onPropertyChange(() => { localStorage.getItem('x'); });
  return <input id="field" ref={field} />;
`);
    expect(compiled.code).toMatch(/window\s*\.\s*addEventListener/);
    expect(compiled.code).toMatch(/document\s*\.\s*title/);
    expect(compiled.code).toMatch(/sessionStorage\s*\.\s*removeItem/);
    expect(compiled.code).toMatch(/console\s*\.\s*error/);
    expect(compiled.code).toMatch(/localStorage\s*\.\s*getItem/);
  });

  test('a JSX ref attribute callback admits Tier 2 directly', () => {
    const compiled = compile(`
  return <input ref={(element) => { if (element) window.focus(); }} />;
`);
    expect(compiled.code).toMatch(/window\s*\.\s*focus\s*\(\s*\)/);
  });

  test('clientOnly components admit Tier 2 in setup, computed and render', () => {
    for (const sidecar of [
      "export const openElement = { root: 'light', ssr: false };",
      "export const openElement = { root: 'light', hydrate: 'only' };",
    ]) {
      const compiled = compile(
        `
  const width = signal(window.innerWidth);
  const saved = computed(() => localStorage.getItem('theme') ?? document.title);
  return <p title={document.title}>{width.value}{saved.value}</p>;
`,
        sidecar,
      );
      expect(compiled.code).toMatch(/window\s*\.\s*innerWidth/);
      expect(compiled.code).toMatch(/localStorage\s*\.\s*getItem/);
      expect(compiled.code).toMatch(/document\s*\.\s*title/);
    }
  });
});

describe('Tier 2 fails closed in SSR-executed scopes with a located actionable diagnostic', () => {
  test('window.innerWidth in top-level setup', () => {
    const sourceText = source('  const width = window.innerWidth;\n  return <p>{width}</p>;');
    const error = compileError(sourceText);
    const diagnostic = error.diagnostics.find((item) =>
      item.message.includes('OEIR_BROWSER_GLOBAL_IN_SSR'),
    )!;
    expect(diagnostic.code).toBe('OEC9043');
    expect(diagnostic.file).toBe(FILE);
    expect(sourceText.slice(diagnostic.start, diagnostic.end)).toBe('window');
    expect(diagnostic.line).toBe(sourceText.slice(0, diagnostic.start).split('\n').length);
    expect(diagnostic.character).toBe(
      diagnostic.start - sourceText.lastIndexOf('\n', diagnostic.start - 1),
    );
    expect(diagnostic.message).toContain("browser/DOM global 'window' is client-only");
    expect(diagnostic.message).toContain('SSR');
    expect(diagnostic.message).toContain('fix:');
    expect(diagnostic.message).toContain('effect()');
    expect(diagnostic.message).toContain('onConnect()');
    expect(diagnostic.message).toContain('event handler');
  });

  test('document.title in an SSR render expression', () => {
    const diagnostic = bodyError('  return <p>{document.title}</p>;');
    expect(diagnostic.code).toBe('OEC9043');
    expect(diagnostic.message).toContain("browser/DOM global 'document'");
  });

  test('localStorage.getItem(...) in computed(...)', () => {
    const diagnostic = bodyError(`
  const theme = computed(() => localStorage.getItem('theme'));
  return <p>{theme.value}</p>;
`);
    expect(diagnostic.code).toBe('OEC9043');
    expect(diagnostic.message).toContain("browser/DOM global 'localStorage'");
  });

  test('setInterval at top-level setup', () => {
    const diagnostic = bodyError(`
  const id = setInterval(() => {}, 100);
  return <p>{id}</p>;
`);
    expect(diagnostic.message).toContain("browser/DOM global 'setInterval'");
  });

  test('setInterval as a bare top-level setup statement reports the Tier 2 diagnostic', () => {
    const diagnostic = bodyError(`
  setInterval(() => {}, 100);
  return <p>{props.value}</p>;
`);
    expect(diagnostic.code).toBe('OEC9043');
    expect(diagnostic.message).toContain("browser/DOM global 'setInterval'");
    expect(diagnostic.message).toContain('effect()');
  });

  test('performance.now() and new CustomEvent(...) in SSR expressions', () => {
    expect(bodyError('  return <p>{performance.now()}</p>;').message).toContain("'performance'");
    expect(
      bodyError(`  return <button onClick={new CustomEvent('early')}>x</button>;`).message,
    ).toContain("'CustomEvent'");
  });

  test('ssr: true remains SSR-executed and keeps the Tier 2 refusal', () => {
    const error = compileError(
      source(
        '  const width = window.innerWidth;\n  return <p>{width}</p>;',
        "export const openElement = { root: 'light', ssr: true };",
      ),
    );
    expect(
      error.diagnostics.some((item) => item.message.includes('OEIR_BROWSER_GLOBAL_IN_SSR')),
    ).toBe(true);
  });

  test('resolver diagnostics expose reason and fix fields at the authored identifier', () => {
    const sourceText = `function Probe() {
  const width = window.innerWidth;
  return <p>{width}</p>;
}`;
    const sourceFile = ts.createSourceFile(
      FILE,
      sourceText,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.TSX,
    );
    const component = sourceFile.statements.find(ts.isFunctionDeclaration)!;
    const resolved = resolveModule(sourceFile, { components: [component] });
    const initializer = (component.body!.statements[0] as ts.VariableStatement).declarationList
      .declarations[0]!.initializer!;
    const resolution = resolved.resolveExpression(initializer, 'setup');
    const diagnostic = resolution.diagnostics.find(
      (item) => item.code === 'OEIR_BROWSER_GLOBAL_IN_SSR',
    )!;
    expect(diagnostic.reason).toContain("browser/DOM global 'window' is client-only");
    expect(diagnostic.fix).toContain('effect()');
    expect(sourceText.slice(diagnostic.span.start, diagnostic.span.end)).toBe('window');
  });
});

describe('client-only sidecar fact and backward compatibility', () => {
  test('isClientOnlyModule reads ssr: false and hydrate: only from the sidecar', () => {
    const detect = (sidecar: string): boolean =>
      isClientOnlyModule(
        ts.createSourceFile(
          FILE,
          `${sidecar}\nfunction Probe() { return <p />; }`,
          ts.ScriptTarget.ES2022,
          true,
          ts.ScriptKind.TSX,
        ),
      );
    expect(detect("export const openElement = { root: 'light', ssr: false };")).toBe(true);
    expect(detect("export const openElement = { root: 'light', hydrate: 'only' };")).toBe(true);
    expect(detect('export const openElement = ({ ssr: false });')).toBe(true);
    expect(detect("export const openElement = { root: 'light', ssr: true };")).toBe(false);
    expect(detect("export const openElement = { root: 'light', hydrate: 'idle' };")).toBe(false);
    expect(detect("export const openElement = { root: 'light' };")).toBe(false);
  });

  test('isClientOnlyModule agrees with the authoritative island metadata reader', () => {
    for (const sidecar of [
      "export const openElement = { root: 'light', ssr: false };",
      "export const openElement = { root: 'light', hydrate: 'only' };",
      "export const openElement = ({ ssr: false, hydrate: 'only' });",
      "export const openElement = { root: 'light', ssr: true };",
      "export const openElement = { root: 'light', hydrate: 'idle' };",
      "export const openElement = { root: 'shadow' };",
    ]) {
      const sourceFile = ts.createSourceFile(
        FILE,
        `${sidecar}\nfunction Probe() { return <p />; }`,
        ts.ScriptTarget.ES2022,
        true,
        ts.ScriptKind.TSX,
      );
      const metadata = readIslandMetadata(sourceFile);
      expect(metadata.kind, sidecar).toBe('read');
      const facts = metadata.kind === 'read' ? metadata.facts : null;
      expect(isClientOnlyModule(sourceFile), sidecar).toBe(facts?.clientOnly ?? false);
    }
  });

  test('globalThis.* remains a valid dual-track spelling in SSR setup', () => {
    const compiled = compile(`
  const width = globalThis.window.innerWidth;
  return <p>{width}</p>;
`);
    expect(compiled.code).toMatch(/globalThis\s*\.\s*window\s*\.\s*innerWidth/);
  });

  test('shadowed local bindings named location, history, document and window never falsely trigger Tier 2', () => {
    const compiled = compile(`
  const history = props.value;
  const location = history.toUpperCase();
  const document = { title: location };
  const window = { innerWidth: document.title.length };
  return <p>{history}{location}{document.title}{window.innerWidth}</p>;
`);
    expect(compiled.code).toMatch(/const\s+history\s*=/);
    expect(compiled.code).toMatch(/const\s+location\s*=/);
    expect(compiled.code).toMatch(/const\s+document\s*=/);
    expect(compiled.code).toMatch(/const\s+window\s*=/);
  });

  test('destructured props and helper parameters shadow Tier 2 names', () => {
    const destructured = compileGeneratedElementIfAdmitted(
      `import { computed } from '@openelement/element';
export const openElement = { root: 'light' };
export default function Probe({ location, history }: { location: string; history: string }) {
  const label = computed(() => location + history);
  return <p>{label.value}</p>;
}
`,
      FILE,
      { site: SITE },
    );
    expect(destructured, 'destructured location/history props are local bindings').not.toBeNull();

    const compiled = compile(`
  const helper = (window: string) => window;
  const label = helper(props.value);
  return <p>{label}</p>;
`);
    expect(compiled.code).toMatch(/\(\s*window\s*\)\s*=>\s*window/);
  });

  test('a component-local helper parameter shadowing location/history is admitted', () => {
    const compiled = compile(`
  const helper = (location: string, history: string) => location + history;
  return <button onClick={() => helper(props.value, 'x')}>{props.value}</button>;
`);
    expect(compiled.code).toMatch(/location\s*\+\s*history/);
  });

  test('a local function declaration parameter named window resolves locally', () => {
    const compiled = compile(`
  function helper(window: { innerWidth: number }) {
    return window.innerWidth;
  }
  return <p>{helper({ innerWidth: props.value.length })}</p>;
`);
    expect(compiled.code).toMatch(/window\s*\.\s*innerWidth/);
  });
});
