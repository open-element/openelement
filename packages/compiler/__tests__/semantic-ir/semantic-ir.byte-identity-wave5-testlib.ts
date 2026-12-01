/**
 * Wave-5 L2 byte-identity corpus: the four passes the L2 split touches.
 *
 * The L1 corpus (`semantic-ir.byte-identity-testlib.ts`) covers the emitter
 * lanes. The wave-5 L2 lane splits four further passes, so each one needs its
 * own captured artifacts before a line moves:
 *
 * - `server-component` — the server function component admission + generative
 *   constructor lowering (`compileServerComponentModule`): the generated module
 *   text, its source map, the component/class-candidate metadata, and one
 *   fail-closed refusal record;
 * - `module-analysis` — the bundler-neutral module fact scan
 *   (`analyzeModuleSemantics`) with the host vocabulary and specifier
 *   collection on: class/decorator/registration facts and page/island facts;
 * - `expression-lowering` — the M03 text mechanics (`lowerExpressionText`):
 *   lowered text, anchors, replaced JSX spans and diagnostics, for a JSX
 *   expression and a TypeScript-erasure expression;
 * - `component-package` — the ADR-0187 producer (`buildComponentPackage`): the
 *   generated publish package.json, the componentManifest document, the staged
 *   file list and the text of every staged file.
 *
 * The snapshot is captured at the wave-5 L2 base commit (`568a62367`); the L1
 * corpus was captured at `76d62721e` and is byte-equal at the new anchor, so
 * the gate remains "BASE bytes, branch bytes, identical" for the whole corpus.
 * Regeneration is the same deliberate, documented switch the L1 testlib uses.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { buildComponentPackage } from '../../src/internal/compiler/component-package-build/build.ts';
import { lowerExpressionText } from '../../src/internal/compiler/semantic-core/expression-lowering.ts';
import { analyzeModuleSemantics } from '../../src/internal/compiler/semantic-core/module-analysis.ts';
import { compileServerComponentModule } from '../../src/internal/compiler/semantic-core/server-component.ts';
import {
  type CaseArtifacts,
  type CorpusCase,
  digestCases,
  refusalArtifacts,
  stableJson,
} from './semantic-ir.byte-identity-testlib.ts';

/** The repository root, anchored at this file's location (never `process.cwd()`). */
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

// ─── Server component lane ──────────────────────────────────────────

/** The nested server function component the constructor lane composes by call. */
const SERVER_COMPONENT_CHILD = `export function Shell(props: { title: string; children?: string }) {
  return <section class="shell"><h2>{props.title}</h2>{props.children}</section>;
}
`;

/**
 * The server constructor artifact's admitted shapes in one module: static and
 * dynamic attributes, the class sink, when/else parts, an each block with
 * per-item attribute slots, a `__ssr` host with slot groups, a nested server
 * function component call, and an arrow component (the two admitted
 * declaration forms).
 */
const SERVER_COMPONENT_PAGE = `import { Shell } from './shell.tsx';

export function Panel(props: {
  title: string;
  open: boolean;
  rows: Array<{ href: string; label: string }>;
}) {
  return (
    <article class={props.open ? 'panel panel-open' : 'panel'}>
      <h1 data-kind="static">{props.title}</h1>
      {props.open ? <p class="on">open</p> : <em>closed</em>}
      <nav>{props.rows.map((row) => <a key={row.href} href={row.href}>{row.label}</a>)}</nav>
      <my-card title={props.title}><b slot="header">head</b>body</my-card>
      <Shell title={props.title}><p>nested</p></Shell>
    </article>
  );
}

export const Badge = (props: { label: string }) => <b class="badge">{props.label}</b>;
`;

/** An exported JSX function outside the admitted single-return shape. */
const SERVER_COMPONENT_NEAR_MISS = `export function Page(props: { title: string }) {
  const title = props.title;
  return <h1>{title}</h1>;
}
`;

// ─── Module-analysis lane ───────────────────────────────────────────

/** Class-admission and registration facts: decorator, tagName, registry, JSX. */
const ANALYSIS_CLASS_REGISTRATION = `import { OpenElement, element } from '@openelement/element';
import { defineElement } from '@openelement/router';

export const tagName = 'my-card';

@element('my-card')
class Card extends OpenElement {
  render() {
    return null;
  }
}

@element(tagName)
export default class Panel extends OpenElement {}

defineElement('my-badge', () => null);
customElements.define('my-widget', class extends HTMLElement {});
export const view = <my-card><span onClick={handler}>x</span></my-card>;
`;

/**
 * Page/island facts: host-injected page vocabulary, the sidecar statement, the
 * relative/package specifier split, the enhancement flag and interaction-event
 * facts.
 */
const ANALYSIS_PAGE_ISLAND = `import { signal } from '@openelement/element';
import { definePage } from '@openelement/router';
import { helper } from './helper.ts';

export const openElement = defineIslandConfig({ tag: 'my-island' });

export function Page(props: { title: string }) {
  return <section><h1>{props.title}</h1></section>;
}

const lazy = import('./lazy.ts');
const markup = \`<div data-open-enhance="true">x</div>\`;
export { helper } from './helper.ts';
export default definePage(Page);
void signal; void lazy; void markup;
`;

/** The vocabulary a host injects for the module-scan corpus cases. */
const ANALYSIS_VOCABULARY = [
  { moduleSpecifier: '@openelement/router', exportName: 'definePage', kind: 'page-definition' },
  {
    moduleSpecifier: '@openelement/router',
    exportName: 'defineElement',
    kind: 'element-registration',
  },
] as const;

// ─── Expression-lowering lane ───────────────────────────────────────

/** A conditional JSX expression: every JSX node is replaced by a recipe call. */
const LOWERING_JSX = `function Fixture(props) {
  return props.open ? <p class="on">open</p> : <em>closed</em>;
}`;

/** A TypeScript-only construct: erasure runs in the same transform as JSX. */
const LOWERING_ERASURE = `function Fixture(value) {
  return value as number;
}`;

// ─── Component-package lane ─────────────────────────────────────────

/**
 * The staged component-package library: two compiled component modules, each
 * with its authored sheet, so the producer corpus covers discovery, the recipe
 * lane copy, style staging, declaration emit, the manifest document and the
 * generated publish package.json.
 */
const PACKAGE_LIBRARY: ReadonlyArray<{ readonly path: string; readonly content: string }> = [
  {
    path: 'package.json',
    content: JSON.stringify(
      {
        name: '@acme/byte-identity-kit',
        version: '1.0.0',
        private: true,
        type: 'module',
        description: 'byte-identity corpus component package',
        license: 'MIT',
        exports: {
          './leaf': './src/leaf.tsx',
          './badge': './src/badge.tsx',
        },
        dependencies: {},
      },
      null,
      2,
    ),
  },
  {
    path: 'src/leaf.tsx',
    content:
      "import './leaf.css';\n" +
      '\n' +
      'export interface LeafProps {\n' +
      '  readonly label: string;\n' +
      '}\n' +
      '\n' +
      'export function Leaf(props: LeafProps) {\n' +
      "  return <p class='leaf'>{props.label}</p>;\n" +
      '}\n',
  },
  {
    path: 'src/badge.tsx',
    content:
      "import './badge.css';\n" +
      '\n' +
      'export interface BadgeProps {\n' +
      '  readonly text: string;\n' +
      '}\n' +
      '\n' +
      'export function Badge(props: BadgeProps) {\n' +
      '  return (\n' +
      "    <span class='badge' data-kind='static'>\n" +
      '      {props.text}\n' +
      '    </span>\n' +
      '  );\n' +
      '}\n',
  },
  { path: 'src/leaf.css', content: '.leaf {\n  color: #123456;\n}\n' },
  { path: 'src/badge.css', content: '.badge {\n  color: #654321;\n}\n' },
];

/** The wave-5 L2 corpus cases, appended to the L1 corpus in one stable order. */
export const WAVE5_CORPUS: readonly CorpusCase[] = [
  {
    name: 'sc-constructor-artifact',
    lane: 'server-component',
    file: '/proj/app/server/panel.tsx',
    source: SERVER_COMPONENT_PAGE,
  },
  {
    name: 'sc-near-miss-refusal',
    lane: 'server-component',
    file: '/proj/app/server/near-miss.tsx',
    source: SERVER_COMPONENT_NEAR_MISS,
  },
  {
    name: 'analysis-class-registration',
    lane: 'module-analysis',
    file: '/proj/app/islands/class-card.tsx',
    source: ANALYSIS_CLASS_REGISTRATION,
  },
  {
    name: 'analysis-page-island',
    lane: 'module-analysis',
    file: '/proj/app/routes/index.tsx',
    source: ANALYSIS_PAGE_ISLAND,
  },
  {
    name: 'lowering-jsx-conditional',
    lane: 'expression-lowering',
    file: '/proj/src/lowering-jsx.tsx',
    source: LOWERING_JSX,
  },
  {
    name: 'lowering-erasure',
    lane: 'expression-lowering',
    file: '/proj/src/lowering-erasure.tsx',
    source: LOWERING_ERASURE,
  },
  {
    name: 'package-producer-staged',
    lane: 'component-package',
    file: '/proj/packages/acme-kit/package.json',
    source: '',
  },
];

// ─── Capture ────────────────────────────────────────────────────────

/**
 * The server constructor artifact: the generated module text, its source map
 * and the returned component/class-candidate metadata. The nested composition
 * resolves `./shell.tsx` through the host resolver, exactly like a host build.
 * A fail-closed shape captures its diagnostics instead (the refusal record is
 * part of the artifact contract).
 */
function serverComponentArtifacts(corpusCase: CorpusCase): CaseArtifacts {
  try {
    const compiled = compileServerComponentModule(corpusCase.source, corpusCase.file, {
      compiledTags: ['my-card'],
      resolveModule: (specifier) =>
        specifier === './shell.tsx' ? SERVER_COMPONENT_CHILD : undefined,
    });
    if (compiled === null) return { serverComponentModule: 'declined' };
    return {
      serverComponentModule: compiled.code,
      serverComponentMap: stableJson(compiled.map),
      serverComponentMeta: stableJson({
        components: compiled.components,
        classCandidates: compiled.classCandidates ?? [],
      }),
    };
  } catch (error) {
    return refusalArtifacts(error);
  }
}

/** The bundler-neutral module facts, with the host vocabulary and specifiers on. */
function moduleAnalysisArtifacts(corpusCase: CorpusCase): CaseArtifacts {
  const facts = analyzeModuleSemantics(corpusCase.source, corpusCase.file, {
    vocabulary: ANALYSIS_VOCABULARY,
    collectSpecifiers: true,
  });
  return { analysisFacts: stableJson(facts) };
}

/** First node matching `predicate`, depth-first in authored order. */
function findNode<T extends ts.Node>(root: ts.Node, predicate: (node: ts.Node) => node is T): T {
  let found: T | undefined;
  const visit = (node: ts.Node): void => {
    if (found !== undefined) return;
    if (predicate(node)) {
      found = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
  if (found === undefined) throw new Error('the corpus node is missing from the authored source');
  return found;
}

/**
 * The lowered expression text plus every artifact the expression registry
 * consumes from it (anchors, replaced JSX spans, diagnostics). Recipe ids are
 * assigned in traversal order, so the digests pin the marker/print pipeline.
 */
function expressionLoweringArtifacts(corpusCase: CorpusCase): CaseArtifacts {
  const sourceFile = ts.createSourceFile(
    corpusCase.file,
    corpusCase.source,
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.TSX,
  );
  const expression = findNode(sourceFile, ts.isReturnStatement).expression!;
  let nextId = 0;
  const lowered = lowerExpressionText(sourceFile, expression, {
    recipeReference: () => ({ callee: '__oe_recipe_ref', id: `r${nextId++}` }),
  });
  return {
    loweredText: lowered.text,
    loweredAnchors: stableJson(lowered.anchors),
    loweredSpans: stableJson(lowered.replacedJsxSpans),
    loweredDiagnostics: stableJson(lowered.diagnostics),
  };
}

/**
 * One staged component package: the generated publish package.json, the
 * componentManifest document, the staged file list and the text of every
 * staged file. The library lives under the repository `.tmp/` (git-ignored) so
 * the producer resolves the workspace's own element/protocol packages, exactly
 * like the producer suite's fixtures.
 */
function componentPackageArtifacts(): CaseArtifacts {
  // `mkdtempSync` creates the leaf directory only, so the git-ignored `.tmp/`
  // root must exist before the first staged package; the producer suite's
  // testlib creates it too, and relying on that made this gate order-dependent.
  mkdirSync(join(REPO_ROOT, '.tmp'), { recursive: true });
  const root = mkdtempSync(join(REPO_ROOT, '.tmp', 'byte-identity-package-'));
  const outDir = join(root, 'dist-package');
  try {
    for (const file of PACKAGE_LIBRARY) {
      const target = join(root, ...file.path.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, file.content, 'utf8');
    }
    const built = buildComponentPackage({ root, outDir });
    const stagedTexts: Record<string, string> = {};
    for (const file of built.files) {
      stagedTexts[file] = readFileSync(join(outDir, ...file.split('/')), 'utf8');
    }
    return {
      packageJson: stableJson(built.packageJson),
      componentManifest: stableJson(built.componentManifest),
      packageFiles: stableJson(built.files),
      packageModules: stableJson(built.modules),
      stagedTexts: stableJson(stagedTexts),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Capture one wave-5 corpus case through its production lane. */
export function captureWave5Case(corpusCase: CorpusCase): CaseArtifacts {
  switch (corpusCase.lane) {
    case 'server-component':
      return serverComponentArtifacts(corpusCase);
    case 'module-analysis':
      return moduleAnalysisArtifacts(corpusCase);
    case 'expression-lowering':
      return expressionLoweringArtifacts(corpusCase);
    case 'component-package':
      return componentPackageArtifacts();
    default:
      throw new Error(`not a wave-5 corpus lane: ${corpusCase.lane}`);
  }
}

/** The wave-5 digest table, merged with the L1 table by the gate suite. */
export function digestWave5Corpus(): Record<string, Record<string, string>> {
  return digestCases(WAVE5_CORPUS, captureWave5Case);
}
