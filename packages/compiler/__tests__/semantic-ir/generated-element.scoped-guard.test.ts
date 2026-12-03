import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium, firefox, webkit } from 'playwright';
import ts from 'typescript';
import { build } from 'vite';
import { REPO_ROOT } from './testlib/element-classifier.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const TAG = 'oe-scoped-guard-probe';

const sidecar = `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${TAG}', root: 'light',
  properties: { a: { default: false }, b: { default: false },
    c: { default: false }, trace: { attribute: false, default: {} },
    label: { default: 'fallback' } },
});
`;

const source =
  sidecar +
  `
function Probe(props: {
  a: boolean; b: boolean; c: boolean; label: string;
  trace: { run?: (key: string, value: string) => string };
}) {
  if (props.a) {
    const value = props.trace.run?.('local', props.label) ?? props.label.toUpperCase();
    if (props.b && value.length > 0) {
      const value = props.trace.run?.('shadow', props.label) ?? props.label;
      return <p id="first">{value}</p>;
    } else if (props.c) return 'prefix-' + value;
  }
  const value = props.trace.run?.('fallback', props.label) ?? props.label;
  return <p id="fallback">{value}</p>;
}
export default Probe;
`;

test('emits an SSR producer and claim for scoped nested guards and a text return', () => {
  const artifact = compileGeneratedElementIfAdmitted(source, 'app/islands/scoped-guard-probe.tsx', {
    site: { tag: TAG },
  });
  expect(artifact?.lightSsr).toBe(true);
  expect(artifact?.code).toContain('export function Probe__ssr');
  expect(artifact?.code).toContain('Probe__claim');
});

test('a guard directly returns concatenated text', () => {
  const mode = source.replace(
    "else if (props.c) return 'prefix-' + value;",
    "else if (props.c) return 'prefix-' + props.label;",
  );
  const artifact = compileGeneratedElementIfAdmitted(mode, 'app/islands/scoped-guard-probe.tsx', {
    site: { tag: TAG },
  });
  expect(artifact?.lightSsr).toBe(true);
  expect(artifact?.code).toMatch(/'prefix-'\s*\+\s*props\s*\.\s*label/);

  const invalid = mode.replace("'prefix-' + props.label", "'prefix-' + <p/>");
  expect(() =>
    compileGeneratedElementIfAdmitted(invalid, 'app/islands/scoped-guard-probe.tsx', {
      site: { tag: TAG },
    }),
  ).toThrow(/scoped-guard-probe\.tsx:\d+:\d+ - error OEC9042/);
});

test.each(['tag`prefix-${props.label}`', '`prefix-${<p/>}`'])(
  'keeps a source-located refusal for a non-text template return (%s)',
  (expression) => {
    const invalid = source.replace("'prefix-' + value", expression);
    expect(() =>
      compileGeneratedElementIfAdmitted(invalid, 'app/islands/scoped-guard-probe.tsx', {
        site: { tag: TAG },
      }),
    ).toThrow(/scoped-guard-probe\.tsx:\d+:\d+ - error OEC9042/);
  },
);

test('admits JSX inside a guarded ternary with text returns on other paths', () => {
  const conditional = source
    .replace(
      'return <p id="first">{value}</p>;',
      'return props.c ? <p id="first">{value}</p> : value;',
    )
    .replace('return <p id="fallback">{value}</p>;', 'return value;');
  const artifact = compileGeneratedElementIfAdmitted(
    conditional,
    'app/islands/scoped-guard-probe.tsx',
    { site: { tag: TAG } },
  );
  expect(artifact?.lightSsr).toBe(true);
});

test('refuses instance lifecycle registration inside a partly returning guard', () => {
  const lifecycle =
    "import { onConnect } from '@openelement/element/lifecycle';\n" +
    source.replace('    const value', '    onConnect(() => {});\n    const value');
  expect(() =>
    compileGeneratedElementIfAdmitted(lifecycle, 'app/islands/scoped-guard-probe.tsx', {
      site: { tag: TAG },
    }),
  ).toThrow(/OEC9041: statement 'ExpressionStatement' is outside the admitted component grammar/);
});

const shadowLet = source.replace('const value = props.trace.run', 'let value = props.trace.run');

test('keeps a source-located refusal for a scoped let even when its shadowed name typechecks', () => {
  expect(() =>
    compileGeneratedElementIfAdmitted(shadowLet, 'app/islands/scoped-guard-probe.tsx', {
      site: { tag: TAG },
    }),
  ).toThrow(
    /scoped-guard-probe\.tsx:15:5 - error OEC9041: a guarded local must be a const declaration/,
  );
});

const mixedSources = [
  {
    kind: 'block',
    body: `function Probe(props: { a: boolean; label: string }) {
      const text = props.label;
      return props.a ? <p id="mixed">{text}</p> : text;
    }
    export default Probe;`,
  },
  {
    kind: 'concise',
    body: `const Probe = (props: { a: boolean; label: string }) =>
      props.a ? <p id="mixed">{props.label}</p> : props.label;
    export default Probe;`,
  },
].map(({ kind, body }) => {
  const tag = `${TAG}-${kind}`;
  const authored =
    `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${tag}', root: 'light',
  properties: { a: { default: false }, label: { default: 'fallback' } },
});
` + body;
  return { kind, tag, authored };
});

test.each(mixedSources)(
  'emits a mixed JSX/text conditional in a straight-line $kind body',
  ({ tag, authored }) => {
    const artifact = compileGeneratedElementIfAdmitted(authored, `app/islands/${tag}.tsx`, {
      site: { tag },
    });
    expect(artifact?.lightSsr).toBe(true);
    expect(artifact?.code).toContain('Probe__claim');
  },
);

interface ProbeProps {
  a: boolean;
  b: boolean;
  c: boolean;
  label: string;
  trace: { run?: (name: string, value: string) => string };
}
type ProbeHost = HTMLElement & ProbeProps & { dispose(): void };

declare global {
  interface Window {
    __guardProbe: {
      Probe: CustomElementConstructor;
      Probe__ssr: (props: ProbeProps, host: { bindings: object }) => string;
      mixed: Record<
        string,
        {
          Element: CustomElementConstructor;
          ssr: (props: Pick<ProbeProps, 'a' | 'label'>, host: { bindings: object }) => string;
        }
      >;
    };
  }
}

let scratch: string;
let browserBundle: string;

beforeAll(async () => {
  scratch = await mkdtemp(join(REPO_ROOT, 'node_modules/.scoped-guard-'));
  const authored = join(scratch, 'scoped-guard-probe.tsx');
  const files: Array<readonly [string, string]> = [
    [authored, source],
    [join(scratch, 'scoped-guard-let.tsx'), shadowLet],
    ...mixedSources.map(({ tag, authored }) => [join(scratch, `${tag}.tsx`), authored] as const),
  ];
  await Promise.all(files.map(([path, contents]) => writeFile(path, contents)));
  const program = ts.createProgram(
    files.map(([path]) => path),
    {
      strict: true,
      skipLibCheck: true,
      allowImportingTsExtensions: true,
      paths: { '@openelement/router': [join(REPO_ROOT, 'packages/router/src/index.ts')] },
      noEmit: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: '@openelement/element',
    },
  );
  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(
    diagnostics.map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
  ).toEqual([]);

  const artifact = compileGeneratedElementIfAdmitted(source, authored, {
    authoredSource: source,
    site: { tag: TAG },
  });
  expect(artifact?.lightSsr).toBe(true);
  await writeFile(join(scratch, 'generated.ts'), artifact!.code);
  const mixedImports = await Promise.all(
    mixedSources.map(async ({ kind, tag, authored }) => {
      const result = compileGeneratedElementIfAdmitted(authored, `app/islands/${tag}.tsx`, {
        site: { tag },
      });
      expect(result?.lightSsr).toBe(true);
      await writeFile(join(scratch, `generated-${kind}.ts`), result!.code);
      return `import ${kind}, { Probe__ssr as ${kind}Ssr } from './generated-${kind}.ts';`;
    }),
  );
  await writeFile(
    join(scratch, 'entry.ts'),
    [
      "import Probe, { Probe__ssr } from './generated.ts';",
      ...mixedImports,
      'window.__guardProbe = { Probe, Probe__ssr, mixed: { block: { Element: block, ssr: blockSsr }, concise: { Element: concise, ssr: conciseSsr } } };',
    ].join('\n'),
  );
  await build({
    root: scratch,
    configFile: false,
    logLevel: 'warn',
    build: {
      minify: false,
      lib: {
        entry: 'entry.ts',
        name: 'GuardProbe',
        formats: ['iife'],
        fileName: () => 'browser.js',
      },
    },
  });
  browserBundle = join(scratch, 'dist/browser.js');
}, 60_000);

afterAll(async () => {
  if (scratch !== undefined) await rm(scratch, { recursive: true, force: true });
});

for (const [engine, browserType] of Object.entries({ chromium, firefox, webkit })) {
  test(`${engine} mounts, claims, updates and releases shared-fallback guards`, async () => {
    const browser = await browserType.launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addScriptTag({ path: browserBundle });
      const result = await page.evaluate((tag) => {
        const { Probe, Probe__ssr, mixed } = window.__guardProbe;
        const reads: string[] = [];
        const trace = {
          run: (name: string, label: string) => {
            reads.push(name);
            if (name === 'local') return label.toUpperCase();
            return name === 'shadow' ? `shadow:${label}` : label;
          },
        };
        const produce = (a: boolean, b: boolean, c: boolean) => {
          const html = Probe__ssr(
            {
              get a() {
                reads.push('a');
                return a;
              },
              get b() {
                reads.push('b');
                return b;
              },
              get c() {
                reads.push('c');
                return c;
              },
              label: 'fallback',
              trace,
            },
            { bindings: {} },
          );
          return { html, order: reads.splice(0) };
        };
        const server = [
          produce(false, true, true),
          produce(true, false, false),
          produce(true, true, true),
          produce(true, false, true),
        ];

        const parent = document.createElement('div');
        parent.innerHTML = `<${tag}>${server[0]!.html}</${tag}>`;
        document.body.append(parent);
        const claimed = parent.firstElementChild as ProbeHost;
        claimed.trace = trace;
        const adopted = claimed.querySelector('#fallback');
        customElements.define(tag, Probe);
        const claimOrder = reads.splice(0);
        const claimIdentity = adopted === claimed.querySelector('#fallback');

        function exercise(host: ProbeHost) {
          const firstFallback = host.querySelector('#fallback');
          host.a = true;
          const sameFallback = firstFallback === host.querySelector('#fallback');
          const fallbackOrder = reads.splice(0);

          host.b = true;
          const firstText = host.querySelector('#first')?.textContent;
          const firstOrder = reads.splice(0);

          host.label = '';
          const updatedLocalGuard = host.querySelector('#fallback') !== null;
          host.label = 'fallback';
          host.c = true;
          reads.length = 0;
          host.b = false;
          const text = host.textContent;
          const textOrder = reads.splice(0);

          host.a = false;
          const restored = host.querySelector('#fallback');
          const restoredText = restored?.textContent;
          reads.length = 0;
          host.dispose();
          host.b = true;
          const unmounted = host.childNodes.length === 0;
          return {
            sameFallback,
            fallbackOrder,
            firstText,
            firstOrder,
            updatedLocalGuard,
            text,
            textOrder,
            restoredText,
            unmounted,
            detachedReads: reads.splice(0),
          };
        }

        const claim = exercise(claimed);
        const mounted = document.createElement(tag) as ProbeHost;
        mounted.trace = trace;
        parent.append(mounted);
        const mountOrder = reads.splice(0);
        const mount = exercise(mounted);
        const direct = Object.entries(mixed).map(([kind, { Element, ssr }]) => {
          const directTag = `${tag}-${kind}`;
          const rendered = ssr({ a: false, label: '<order>' }, { bindings: {} });
          const wrapper = document.createElement('div');
          wrapper.innerHTML = `<${directTag} label="&lt;order&gt;">${rendered}</${directTag}>`;
          parent.append(wrapper);
          const host = wrapper.firstElementChild as ProbeHost;
          const serverText = [...host.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
          customElements.define(directTag, Element);
          const adopted = serverText !== undefined && host.contains(serverText);
          const initial = host.textContent;
          host.a = true;
          const updated = host.querySelector('#mixed')?.textContent;
          return { adopted, initial, updated };
        });
        return { server, claimOrder, claimIdentity, mountOrder, claim, mount, direct };
      }, TAG);
      expect(errors).toEqual([]);
      expect(result.server.map(({ order }) => order)).toEqual([
        ['a', 'fallback'],
        ['a', 'local', 'b', 'c', 'fallback'],
        ['a', 'local', 'b', 'shadow'],
        ['a', 'local', 'b', 'c'],
      ]);
      expect(result.server[0]!.html).toContain('id="fallback"');
      expect(result.server[1]!.html).toBe(result.server[0]!.html);
      expect(result.server[2]!.html).toContain('shadow:fallback');
      expect(result.server[3]!.html).toContain('FALLBACK');
      expect(result.server[3]!.html).not.toContain('<p');
      expect(result.claimIdentity).toBe(true);
      expect(result.claimOrder).toEqual(['fallback']);
      expect(result.mountOrder).toEqual(['fallback']);
      expect(result.direct).toEqual([
        { adopted: true, initial: '<order>', updated: '<order>' },
        { adopted: true, initial: '<order>', updated: '<order>' },
      ]);
      for (const scenario of [result.claim, result.mount]) {
        expect(scenario).toEqual({
          sameFallback: true,
          fallbackOrder: ['local'],
          firstText: 'shadow:fallback',
          firstOrder: ['local', 'shadow'],
          updatedLocalGuard: true,
          text: 'prefix-FALLBACK',
          textOrder: ['local'],
          restoredText: 'fallback',
          unmounted: true,
          detachedReads: [],
        });
      }
    } finally {
      await browser.close();
    }
  }, 30_000);
}
