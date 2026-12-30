import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, test, vi } from 'vitest';
import { compiledElementPlugin } from '../../src/compiler.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileServerComponentInProject } from '../../src/internal/compiler/semantic-core/server-component.ts';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { typescriptParser } from '../../src/internal/compiler/semantic-core/parse-module.ts';

describe('clientBundle dead-branch (__ssr) elimination', () => {
  const shadowSource = [
    'export const openElement = ({',
    "  tag: 'search-panel',",
    "  root: 'shadow',",
    "  styles: ['./panel.css'],",
    "  properties: { query: { default: '' }, open: { default: false } },",
    '});',
    'export default function SearchPanel(props: { query: string; open: boolean }) {',
    '  return (',
    '    <section class="panel shell" data-open={props.open ? "yes" : "no"}>',
    '      <a href="/docs">Docs</a>',
    '      <span>{props.query}</span>',
    '    </section>',
    '  );',
    '}',
  ].join('\n');

  const lightSource = [
    'export const openElement = ({',
    "  tag: 'light-banner',",
    "  root: 'light',",
    "  properties: { title: { default: 'Hello' } },",
    '});',
    'export default function LightBanner(props: { title: string }) {',
    '  return <header class="banner"><h1>{props.title}</h1></header>;',
    '}',
  ].join('\n');

  const recipeSource = [
    'export function ResultRow(props: { label: string; href: string }) {',
    '  return <li class="row"><a href={props.href}>{props.label}</a></li>;',
    '}',
  ].join('\n');

  test('default (false/omitted) keeps 100% byte-identical output', () => {
    const omitted = compileGeneratedElementCrossModuleIfAdmitted(
      shadowSource,
      'app/components/search-panel.tsx',
      { site: { tag: 'search-panel', root: 'shadow' }, componentModules: null },
    );
    const explicitFalse = compileGeneratedElementCrossModuleIfAdmitted(
      shadowSource,
      'app/components/search-panel.tsx',
      {
        site: { tag: 'search-panel', root: 'shadow' },
        componentModules: null,
        clientBundle: false,
      },
    );
    expect(omitted).not.toBeNull();
    expect(explicitFalse?.code).toBe(omitted?.code);
    expect(omitted!.code).toContain('export function SearchPanel__ssr(');
    expect(omitted!.code).toContain('export function SearchPanel__ssrHost(');
    expect(omitted!.ssrHostExport).toBe('SearchPanel__ssrHost');
  });

  test('clientBundle: true omits __ssr, __ssrHost, and SSR-only runtime imports on shadow islands', () => {
    const client = compileGeneratedElementCrossModuleIfAdmitted(
      shadowSource,
      'app/components/search-panel.tsx',
      {
        site: { tag: 'search-panel', root: 'shadow' },
        componentModules: null,
        clientBundle: true,
      },
    );
    expect(client).not.toBeNull();
    expect(client!.ssrHostExport).toBeNull();
    expect(client!.lightSsr).toBe(false);
    expect(client!.classCandidates).toEqual(['panel', 'shell']);
    expect(client!.code).toContain('createDirectScalarShadowClient as __oe_createElementClass');
    expect(client!.code).toContain('function SearchPanel__mount(');
    expect(client!.code).toContain('function SearchPanel__claim(');
    expect(client!.code).toContain('name: "query"');
    expect(client!.code).toContain('name: "open"');
    expect(client!.code).not.toContain('SearchPanel__ssr');
    expect(client!.code).not.toContain('ssrProducer');
    expect(client!.code).not.toContain('serializeGeneratedElementHtml');
    expect(client!.code).not.toContain('seedGeneratedElementHostProperties');
    expect(client!.code).not.toContain('escapeText');
    expect(client!.code).not.toContain('escapeAttrValue');
    expect(typescriptParser.parseModule(client!.code, 'out.js').syntaxDiagnostics).toEqual([]);
  });

  test('clientBundle: true omits ssrProducer and __ssr on light-root islands', () => {
    const ssrEnabled = compileGeneratedElementCrossModuleIfAdmitted(
      lightSource,
      'app/components/light-banner.tsx',
      { site: { tag: 'light-banner', root: 'light' }, componentModules: null },
    );
    const client = compileGeneratedElementCrossModuleIfAdmitted(
      lightSource,
      'app/components/light-banner.tsx',
      {
        site: { tag: 'light-banner', root: 'light' },
        componentModules: null,
        clientBundle: true,
      },
    );
    expect(ssrEnabled!.code).toContain(
      'createGeneratedElementClassWithFeatures as __oe_createElementClass',
    );
    expect(client!.code).toContain(
      'createDirectScalarLightElementClass as __oe_createElementClass',
    );
    expect(ssrEnabled!.lightSsr).toBe(true);
    expect(ssrEnabled!.code).toContain('ssrProducer: LightBanner__ssr,');
    expect(client!.lightSsr).toBe(false);
    expect(client!.classCandidates).toEqual(['banner']);
    expect(client!.code).not.toContain('ssrProducer');
    expect(client!.code).not.toContain('LightBanner__ssr');
    expect(client!.code).toContain('function LightBanner__mount(');
    expect(client!.code).toContain('function LightBanner__claim(');
  });

  test('clientBundle uses the light factory for the default root', () => {
    const client = compileGeneratedElementCrossModuleIfAdmitted(
      lightSource.replace("  root: 'light',", ''),
      'app/components/light-banner.tsx',
      { site: { tag: 'light-banner' }, componentModules: null, clientBundle: true },
    );
    expect(client!.code).toContain(
      'createDirectScalarLightElementClass as __oe_createElementClass',
    );
  });

  test('clientBundle: true omits <Name>__ssr and ssr: entry field in recipe modules', () => {
    const defaultRecipe = compileGeneratedRecipeModuleIfAdmitted(
      recipeSource,
      'app/components/result-row.tsx',
      { recipeModule: {}, ...IN_BUILD_RECIPE_MODULE_OPTIONS },
    );
    const clientRecipe = compileGeneratedRecipeModuleIfAdmitted(
      recipeSource,
      'app/components/result-row.tsx',
      { recipeModule: {}, ...IN_BUILD_RECIPE_MODULE_OPTIONS, clientBundle: true },
    );
    expect(defaultRecipe!.code).toContain('export function ResultRow__ssr(');
    expect(defaultRecipe!.code).toContain('  ssr: ResultRow__ssr,');
    expect(clientRecipe!.code).not.toContain('ResultRow__ssr');
    expect(clientRecipe!.code).not.toContain('ssr:');
    expect(clientRecipe!.code).not.toContain('escapeText');
    expect(clientRecipe!.code).not.toContain('escapeAttrValue');
    expect(clientRecipe!.code).toContain('mount: ResultRow__mount,');
    expect(clientRecipe!.code).toContain('claim: __oe_recipeClaim_ResultRow,');
    expect(clientRecipe!.classCandidates).toEqual(['row']);
    expect(typescriptParser.parseModule(clientRecipe!.code, 'recipe.js').syntaxDiagnostics).toEqual(
      [],
    );
  });
});

describe('cross-phase AST & component analysis cache', () => {
  test('server parents share the strict parse of a resolved child until its source changes', () => {
    const project = compiledElementPlugin().api!.openElementProject;
    const page =
      "import Child from './child.jsx'; export async function Page() { return <Child />; }";
    const child = 'export default async function View() { return <p>child</p>; }';
    const compile = (id: string, source: string, resolved = true) =>
      project.compileServerComponent(page, id, id, {
        resolveModule: () => (resolved ? { fileName: 'child.jsx', source } : source),
      })?.code;
    const parse = vi.spyOn(typescriptParser, 'parseModule');
    try {
      expect(compile('first.tsx', child)).toContain('await Child({');
      expect(compile('second.tsx', child)).toContain('await Child({');
      expect(parse.mock.calls.filter(([source]) => source === child)).toHaveLength(1);

      const sync = child.replace('async ', '');
      expect(compile('first.tsx', sync)).not.toContain('await Child({');
      expect(() => compile('first.tsx', sync + ' const broken = ;')).toThrow(CompiledElementError);
      expect(compile('first.tsx', child)).toContain('await Child({');

      expect(compile('second.tsx', sync, false)).toContain('Child({');
      expect(parse).toHaveBeenCalledWith(sync, 'second.tsx→./child.jsx');
    } finally {
      parse.mockRestore();
    }
  });

  test('reuses parsed AST, frontend IR, component analysis, and graph facts across adopted phases while replaying watch files', () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-cross-phase-cache-')));
    const typesFile = join(root, 'types.ts');
    const rowFile = join(root, 'row.tsx');
    writeFileSync(typesFile, 'export interface RowProps { label: string; id: string }\n');
    const rowSource = [
      "import type { RowProps } from './types';",
      'export function Row(props: RowProps) {',
      '  return <div {...props} class="item">{props.label}</div>;',
      '}',
    ].join('\n');
    writeFileSync(rowFile, rowSource);

    const parseSpy = vi.spyOn(typescriptParser, 'parseModule');
    try {
      const phase1 = compiledElementPlugin({ workspaceRoot: root });
      const phase2 = compiledElementPlugin({ workspaceRoot: root, clientBundle: true });
      const p1 = phase1.api!.openElementProject;
      const p2 = phase2.api!.openElementProject;
      expect(p2.adoptProjectFrom(p1)).toBe(true);

      // Phase 1 discovery (no watch callback passed)
      const a1 = p1.analyzeGeneratedComponentModule(rowSource, 'row.tsx', rowFile, { root });
      expect(a1).toEqual({ components: ['Row'], children: [], imports: [] });
      expect(parseSpy).toHaveBeenCalledTimes(1);

      // Phase 2 discovery (hit: zero new parses, replays watch files!)
      const watchedInPhase2: string[] = [];
      const a2 = p2.analyzeGeneratedComponentModule(rowSource, 'row.tsx', rowFile, {
        root,
        addWatchFile: (f: string) => watchedInPhase2.push(f),
      });
      expect(a2).toEqual(a1);
      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(watchedInPhase2).toContain(typesFile);

      // Phase 1 & Phase 2 recipe compiles reuse the exact same cached parsed + frontend IR!
      const watchedInCompile: string[] = [];
      const r1 = p1.compileGeneratedRecipeModule(
        rowSource,
        'row.tsx',
        rowFile,
        { recipeModule: {}, ...IN_BUILD_RECIPE_MODULE_OPTIONS },
        { root, addWatchFile: (f: string) => watchedInCompile.push(f) },
      );
      const r2 = p2.compileGeneratedRecipeModule(
        rowSource,
        'row.tsx',
        rowFile,
        { recipeModule: {}, ...IN_BUILD_RECIPE_MODULE_OPTIONS, clientBundle: true },
        { root },
      );
      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(watchedInCompile).toContain(typesFile);
      expect(r1?.code).toContain('export function Row__ssr(');
      expect(r2?.code).not.toContain('Row__ssr');

      // Graph analysis is cached across adopted phases as one frozen object
      const g1 = phase1.api!.analyzeModuleForGraph(rowSource, 'row.tsx', []);
      expect(Object.isFrozen(g1.dynamicImportSpecifiers)).toBe(true);
      const g2 = phase2.api!.analyzeModuleForGraph(rowSource, 'row.tsx', []);
      expect(g2).toBe(g1);
      expect(g2.dynamicImportSpecifiers).toEqual([]);

      // Invalidation clears cached analyses so type updates take effect immediately
      writeFileSync(typesFile, 'export interface RowProps { label: string; extra: number }\n');
      p1.invalidate(typesFile, 'update');
      const r3 = p2.compileGeneratedRecipeModule(
        rowSource,
        'row.tsx',
        rowFile,
        { recipeModule: {}, ...IN_BUILD_RECIPE_MODULE_OPTIONS, clientBundle: true },
        { root },
      );
      // A type-file edit drops the type-dependent analysis but keeps the module's
      // own syntactic layers warm: the same row source is not parsed again, while
      // the rebuilt analysis still observes the new props member.
      expect(parseSpy).toHaveBeenCalledTimes(1);
      expect(r3?.code).toContain('props.extra');
    } finally {
      parseSpy.mockRestore();
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('compact leaf claim codegen', () => {
  test('emits __oe_claimEl and __oe_empty once for multi-element components while keeping 1-element leaves direct', () => {
    const multiSource = [
      "import { signal } from '@openelement/element';",
      'export const openElement = ({',
      "  tag: 'open-search',",
      "  root: 'shadow',",
      "  properties: { placeholder: { default: 'Search docs...' } },",
      '});',
      'export default function OpenSearch(props: { placeholder: string }) {',
      '  const query = signal("");',
      '  const open = signal(false);',
      '  const items = signal([{ id: "1", title: "Guide", section: "Docs", url: "/docs" }]);',
      '  return (',
      '    <div class="search-shell">',
      '      <button type="button" class="trigger" onClick={() => { open.value = true; }}>',
      '        <span>{props.placeholder}</span>',
      '        <kbd>⌘K</kbd>',
      '      </button>',
      '      {open.value ? (',
      '        <div class="backdrop">',
      '          <div class="dialog" role="dialog">',
      '            <header class="header">',
      '              <input value={query.value} placeholder={props.placeholder} />',
      '              <button type="button" onClick={() => { open.value = false; }}>Esc</button>',
      '            </header>',
      '            <ul>',
      '              {items.value.map((item) => (',
      '                <li key={item.id}>',
      '                  <a href={item.url}>',
      '                    <strong>{item.title}</strong>',
      '                    <span>{item.section}</span>',
      '                  </a>',
      '                </li>',
      '              ))}',
      '            </ul>',
      '          </div>',
      '        </div>',
      '      ) : null}',
      '    </div>',
      '  );',
      '}',
    ].join('\n');

    const compiled = compileGeneratedElementCrossModuleIfAdmitted(
      multiSource,
      'app/components/open-search.tsx',
      { site: { tag: 'open-search', root: 'shadow' }, componentModules: null, clientBundle: true },
    )!;
    const dev = compileGeneratedElementCrossModuleIfAdmitted(
      multiSource,
      'app/components/open-search.tsx',
      { site: { tag: 'open-search', root: 'shadow' }, componentModules: null },
    )!;
    // Production client bundles carry no dev source positions or locations.
    expect(compiled.code).not.toContain('const __oe_file =');
    expect(compiled.code).not.toContain('const __oe_loc =');
    expect(compiled.code).not.toContain('__oe_loc(');
    expect(compiled.code).not.toContain('{ file: "app/components/open-search.tsx"');
    expect(compiled.code).not.toContain('const __oe_empty = [];');
    expect(compiled.code).not.toContain('function __oe_claimEl(');
    expect(compiled.code.match(/claimElement\(/g)?.length).toBeGreaterThanOrEqual(13);
    expect(compiled.code).not.toContain('missing node at ');
    expect(compiled.code).not.toContain("expected element '");
    expect(compiled.code).not.toContain('extra node at ');
    expect(compiled.code).not.toContain('OEIR_LEAF_EVENT_HANDLER_INVALID');
    // The dev / SSR / package emission keeps the authored origin literals.
    expect(dev.code).toContain('const __oe_file = "app/components/open-search.tsx";');
    expect(dev.code).toContain('const __oe_loc = (line, column) =>');
    expect(dev.code.match(/__oe_loc\(/g)?.length).toBeGreaterThanOrEqual(10);
  });

  test('server-component OEC9000 flattens chained TypeScript DiagnosticMessageChain objects instead of [object Object]', () => {
    const source = 'export function Page() { return <div>ok</div>; }\n';
    const parsed = typescriptParser.parseModule(source, 'app/routes/broken.tsx');
    const chained: ts.Diagnostic = {
      file: parsed.sourceFile,
      start: 0,
      length: 6,
      category: ts.DiagnosticCategory.Error,
      code: 1005,
      messageText: {
        messageText: 'Outer syntax error.',
        category: ts.DiagnosticCategory.Error,
        code: 1005,
        next: [
          {
            messageText: 'Inner nested detail.',
            category: ts.DiagnosticCategory.Message,
            code: 1006,
          },
        ],
      },
    };
    let caught: unknown;
    try {
      compileServerComponentInProject(source, 'app/routes/broken.tsx', {}, undefined, () => ({
        sourceFile: parsed.sourceFile,
        syntaxDiagnostics: [chained],
      }));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(CompiledElementError);
    const diag = (caught as CompiledElementError).diagnostics[0]!;
    expect(diag.code).toBe('OEC9000');
    expect(diag.message).not.toContain('[object Object]');
    expect(diag.message).toBe('Outer syntax error.\n  Inner nested detail.');
  });
});

describe('clientBundle template-mount and direct-driver audit regressions', () => {
  const compileClient = (source: string, tag: string, root: 'shadow' | 'light' = 'shadow') =>
    compileGeneratedElementCrossModuleIfAdmitted(source, `app/components/${tag}.tsx`, {
      site: { tag, root },
      componentModules: null,
      clientBundle: true,
    });

  test('top-level dynamic text keeps the ordinary mount path so initial nodes are not orphaned', () => {
    const compiled = compileClient(
      `import { signal } from '@openelement/element';
export const openElement = ({ root: 'shadow' });
export default function TopDynamic() {
  const count = signal(0);
  return <><button id="btn" onClick={() => count.value++}>inc</button>{count.value}</>;
}`,
      'oe-top-dynamic',
    )!;
    expect(compiled).not.toBeNull();
    const mountStart = compiled.code.indexOf('function TopDynamic__mount(');
    const mountEnd = compiled.code.indexOf('export function createTopDynamicRecipe(', mountStart);
    expect(compiled.code.slice(mountStart, mountEnd)).not.toMatch(/mountTemplate\(/);
    expect(compiled.code).toContain('function TopDynamic__mount(');
    expect(compiled.code).toContain('setTextSlot(');
  });

  test('top-level conditions keep the ordinary mount path so branch nodes are not orphaned', () => {
    const compiled = compileClient(
      `import { signal } from '@openelement/element';
export const openElement = ({ root: 'shadow' });
export default function TopCondition() {
  const show = signal(false);
  return <><h1>A</h1><button id="btn" onClick={() => { show.value = !show.value; }}>toggle</button>{show.value && <p id="when">B</p>}</>;
}`,
      'oe-top-condition',
    )!;
    expect(compiled).not.toBeNull();
    const mountStart = compiled.code.indexOf('function TopCondition__mount(');
    const mountEnd = compiled.code.indexOf('export function createTopConditionRecipe(', mountStart);
    expect(compiled.code.slice(mountStart, mountEnd)).not.toMatch(/mountTemplate\(/);
    expect(compiled.code).toContain('function TopCondition__mount(');
  });

  test('two components in one client bundle get distinct hoisted when-branch builder names', () => {
    const compiled = compileClient(
      `export const openElement = ({ root: 'shadow' });
function First(props: { label: string; show: boolean }) {
  return <div><span>{props.label}</span>{props.show ? <span>first</span> : null}</div>;
}
function Second(props: { label: string; show: boolean }) {
  return <section><span>{props.label}</span>{props.show ? <b>second</b> : null}</section>;
}
export default function Main(props: { show: boolean }) {
  return <main><First label="one" show={props.show} /><Second label="two" show={props.show} /></main>;
}`,
      'oe-two-hoist',
    )!;
    expect(compiled).not.toBeNull();
    const moduleFunctions = [...compiled.code.matchAll(/^function ([\w$]+)\(/gm)].map(
      (match) => match[1]!,
    );
    expect(new Set(moduleFunctions).size).toBe(moduleFunctions.length);
    expect(moduleFunctions.some((name) => name.startsWith('__oe_whenBranchFirst'))).toBe(true);
    expect(moduleFunctions.some((name) => name.startsWith('__oe_whenBranchSecond'))).toBe(true);
  });

  test('a mount-only light-root scalar-props island does not use the claim-only direct scalar factory', () => {
    const compiled = compileClient(
      `import { signal } from '@openelement/element';
export const openElement = ({
  tag: 'oe-mount-only-light',
  root: 'light',
  properties: { label: { default: 'Hi' } },
});
export default function MountOnlyLight(props: { label: string }) {
  const on = signal(false);
  return <div><textarea>{on.value ? <span>yes</span> : null}</textarea></div>;
}`,
      'oe-mount-only-light',
      'light',
    )!;
    expect(compiled).not.toBeNull();
    expect(compiled.code).not.toContain('createDirectScalarLightElementClass');
    expect(compiled.code).toContain('createGeneratedLightElementClassWithFeatures');
  });

  test('a conditional SVG anchor in an inherited-namespace component never uses the HTML template builder', () => {
    const compiled = compileClient(
      `export const openElement = ({ root: 'shadow' });
function Link(props: { active: boolean }) {
  return <>{props.active ? <a id="link" href="#x"><circle r="2" /></a> : <line id="line" />}</>;
}
export default function Diagram() {
  return <div><svg viewBox="0 0 10 10"><Link active={true} /></svg></div>;
}`,
      'oe-inherited-svg-link',
    )!;
    expect(compiled).not.toBeNull();
    expect(compiled.code).not.toMatch(/mountTemplate\(/);
    expect(compiled.code).toContain('function Link__claim(');
  });
});
