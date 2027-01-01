import ts from 'typescript';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import {
  alternateSitePath,
  headerNavItems,
  isZhLang,
  publicUrlPath,
  railItems,
  sectionHref,
  type OutlineItem,
} from './navigation.ts';
import { pageHead } from './head.ts';
import { escapeHtml } from './escape-html.ts';
import { SITE_RELEASE } from './releases.ts';
import { groupedErrorCodes } from './error-codes.ts';
import {
  moduleSpecifier,
  navGroups,
  propsSource,
  SITE_HTML,
  writeServerPageModule,
} from './site-module.ts';
import { errorCodes as elementErrors } from '@openelement/element';
import { errorCodes as routerErrors } from '@openelement/router';

const rootUrl = new URL('./', import.meta.url);
const rootNames: Record<string, Set<string>> = {
  '@openelement/element': new Set([
    'signal',
    'computed',
    'effect',
    'batch',
    'untrack',
    'Signal',
    'ReadonlySignal',
    'WritableSignal',
    'onConnect',
    'onDispose',
    'onError',
    'onPropertyChange',
    'emit',
    'EmitOptions',
    'ref',
    'useHost',
    'LifecycleEnv',
    'createContext',
    'provideContext',
    'useContext',
    'attachContextProvider',
    'Context',
    'defineElement',
    'DefinedElementComponent',
    'DefineElementOptions',
    'ElementPropertyOption',
    'RootMode',
    'trustedHtml',
    'TrustedHtml',
    'setErrorTelemetryHook',
    'OpenElementError',
    'formatError',
    'reportError',
    'errorCodes',
    'RuntimeErrorEvent',
    'ErrorTelemetryHook',
    'RenderError',
  ]),
};

interface SymbolRecord {
  name: string;
  signature: string;
  description: string;
}
interface EntryRecord {
  entry: string;
  symbols: SymbolRecord[];
}

function readReference(): EntryRecord[] {
  const file = fileURLToPath(new URL('./reference-entry.ts', rootUrl));
  const program = ts.createProgram([file], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    allowImportingTsExtensions: true,
    noEmit: true,
  });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  if (!source) throw Error('Reference entry is missing');
  const records: EntryRecord[] = [];
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const entry = statement.moduleSpecifier.text;
    const module = checker.getSymbolAtLocation(statement.moduleSpecifier);
    if (!module) throw Error('Cannot resolve public entry ' + entry);
    const symbols = checker
      .getExportsOfModule(module)
      .flatMap((symbol) => {
        const name = symbol.name;
        if (name === 'default' || (rootNames[entry] && !rootNames[entry].has(name))) return [];
        const actual =
          symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
        const declaration = actual.valueDeclaration ?? actual.declarations?.[0];
        if (!declaration) return [];
        const type = checker.getTypeOfSymbolAtLocation(actual, declaration);
        const signature = checker
          .typeToString(type, declaration, ts.TypeFormatFlags.NoTruncation)
          .slice(0, 700);
        const description = ts.displayPartsToString(actual.getDocumentationComment(checker));
        return [{ name, signature, description }];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
    records.push({ entry, symbols });
  }
  // `element/css-modules` is a types-only entry (an ambient `*.css` module
  // declaration), so it has no runtime module for the type checker to import.
  // Record it explicitly so the reference lists every public entry point.
  records.push({
    entry: '@openelement/element/css-modules',
    symbols: [
      {
        name: '*.css',
        signature: "declare module '*.css' { const sheet: StyleSheetLike; export default sheet; }",
        description:
          'Ambient CSS-module declaration loaded through tsconfig `types`. The default export is the StyleSheetLike the browser or the SSR shim serves.',
      },
    ],
  });
  return records;
}

/**
 * Trim every leading and trailing occurrence of one character in a single
 * linear scan. A regex such as `/^-+|-+$/g` backtracks quadratically on long
 * runs followed by another character; slug inputs come from public symbol names.
 */
export function trimEdges(value: string, char: string): string {
  const code = char.charCodeAt(0);
  let start = 0;
  let end = value.length;
  while (start < end && value.charCodeAt(start) === code) start += 1;
  while (end > start && value.charCodeAt(end - 1) === code) end -= 1;
  return value.slice(start, end);
}

function slug(value: string): string {
  return trimEdges(
    value
      .toLowerCase()
      .replace(/^@openelement\//, '')
      .replace(/[^a-z0-9]+/g, '-'),
    '-',
  );
}

interface ReferenceView {
  html: string;
  outline: OutlineItem[];
}

function referenceHtml(selected: EntryRecord[], lang: string): ReferenceView {
  const zh = isZhLang(lang);
  const outline: OutlineItem[] = selected.map(({ entry }) => ({
    id: 'api-' + slug(entry),
    label: entry,
    level: 2,
  }));
  const jumps = selected
    .map(
      ({ entry }) =>
        '<a class="inline-flex items-center rounded-md border border-border px-2.5 py-1 font-mono text-xs text-foreground no-underline transition-colors hover:bg-muted" href="#api-' +
        slug(entry) +
        '">' +
        escapeHtml(entry) +
        '</a>',
    )
    .join('');
  const sections = selected
    .map(({ entry, symbols }) => {
      const ids = new Map<string, number>();
      const symbolIds = symbols.map((symbol) => {
        const base = 'api-' + slug(entry) + '-' + slug(symbol.name);
        const count = (ids.get(base) ?? 0) + 1;
        ids.set(base, count);
        return count === 1 ? base : base + '-' + count;
      });
      const dataIds = new Map<string, number>();
      const dataSymbols = symbols.map((symbol) => {
        const base = symbol.name.toLowerCase();
        const count = (dataIds.get(base) ?? 0) + 1;
        dataIds.set(base, count);
        return count === 1 ? base : base + '-' + count;
      });
      return (
        '<section class="oe-ref-entry mt-10 scroll-mt-24 first:mt-0" id="api-' +
        slug(entry) +
        '" data-ref-entry>' +
        '<h2 class="mb-4 border-b border-border pb-2 font-mono text-base font-semibold text-foreground">' +
        escapeHtml(entry) +
        '</h2>' +
        (symbols.length
          ? '<ul class="oe-reference-list m-0 grid list-none gap-0 p-0">' +
            symbols
              .map((symbol, index) => {
                const id = symbolIds[index]!;
                return (
                  '<li class="oe-ref-item min-w-0 border-t border-border py-4 first:border-t-0 first:pt-0" data-symbol="' +
                  escapeHtml(dataSymbols[index]!) +
                  '"><h3 class="mb-1.5 scroll-mt-24 font-mono text-sm font-semibold text-foreground" id="' +
                  id +
                  '">' +
                  escapeHtml(symbol.name) +
                  '</h3><pre class="my-1.5 max-w-[70ch] overflow-x-auto rounded-lg border border-border bg-[var(--site-code)] px-3 py-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-[var(--site-code-foreground)]" tabindex="0" role="region" aria-label="' +
                  escapeHtml(entry + ' — ' + symbol.name + ' (' + (index + 1) + ')') +
                  '"><code>' +
                  escapeHtml(symbol.signature) +
                  '</code></pre>' +
                  (symbol.description
                    ? '<p class="mt-1.5 max-w-[70ch] text-[13px] leading-relaxed break-words text-muted-foreground">' +
                      escapeHtml(symbol.description) +
                      '</p>'
                    : '') +
                  '</li>'
                );
              })
              .join('') +
            '</ul>'
          : '<p class="text-[15px] leading-relaxed text-muted-foreground">' +
            (zh ? '没有列出公开符号。' : 'No public symbols are listed.') +
            '</p>') +
        '</section>'
      );
    })
    .join('');
  const filter =
    '<div class="oe-ref-filter mb-6 grid gap-1.5" data-ref-filter>' +
    '<label class="text-sm font-semibold text-foreground" for="ref-filter">' +
    (zh ? '查找导出符号' : 'Find an exported symbol') +
    '</label>' +
    '<input class="input h-11 w-full rounded-lg" id="ref-filter" type="search" autocomplete="off" placeholder="' +
    (zh ? '例如 defineElement' : 'e.g. defineElement') +
    '" data-ref-input>' +
    '<p class="oe-ref-status m-0 min-h-4 font-mono text-[11px] text-muted-foreground" role="status" aria-live="polite" data-ref-status></p>' +
    '</div>';
  return {
    html:
      '<div class="oe-reference" data-reference>' +
      filter +
      '<nav class="oe-ref-jumps mb-8 flex flex-wrap gap-2" aria-label="' +
      (zh ? '包' : 'Packages') +
      '">' +
      jumps +
      '</nav>' +
      sections +
      '</div>',
    outline,
  };
}

function errorsHtml(codes: readonly string[], lang: string): ReferenceView {
  const zh = isZhLang(lang);
  const sorted = groupedErrorCodes(codes);
  const outline: OutlineItem[] = sorted.map(([key]) => ({
    id: 'errors-' + slug(key),
    label: key,
    level: 2,
  }));
  const sections = sorted
    .map(
      ([key, list]) =>
        '<section class="oe-ref-entry mt-10 scroll-mt-24 first:mt-0" id="errors-' +
        slug(key) +
        '"><h2 class="mb-4 border-b border-border pb-2 font-mono text-base font-semibold text-foreground">' +
        escapeHtml(key) +
        '</h2><ul class="oe-error-list m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-4 gap-y-1 p-0">' +
        list
          .map(
            (code) =>
              '<li class="min-w-0 border-b border-dashed border-border py-1.5"><code class="font-mono text-[13px] text-foreground [overflow-wrap:anywhere]">' +
              escapeHtml(code) +
              '</code></li>',
          )
          .join('') +
        '</ul></section>',
    )
    .join('');
  return {
    html:
      '<div class="oe-reference" data-reference>' +
      '<p class="mb-6 text-[15px] leading-relaxed text-muted-foreground">' +
      (zh
        ? 'Element 与 Router 在构建期和运行期发出的错误代码。'
        : 'Error codes emitted by Element and Router at build time and at runtime.') +
      '</p>' +
      sections +
      '</div>',
    outline,
  };
}

export function siteReference(): OpenElementAdapter {
  let entries: EntryRecord[] = [];
  return {
    name: 'site-reference',
    async virtualRoutes(ctx) {
      entries = readReference();
      const dir = join(ctx.root, '.openElement/site-reference');
      await mkdir(dir, { recursive: true });
      const routes = [];
      for (const lang of ['en', 'zh']) {
        const zh = isZhLang(lang);
        for (const name of ['element', 'router']) {
          const selected = entries.filter(
            ({ entry }) =>
              entry === '@openelement/' + name || entry.startsWith('@openelement/' + name + '/'),
          );
          const title = name === 'element' ? 'Element API' : 'Router API';
          const headTitle = zh ? title + ' 参考' : title;
          const routePath = (lang === 'zh' ? '/zh' : '') + '/reference/' + name;
          const path = publicUrlPath(routePath);
          const groups = navGroups(lang, path);
          const alternate = alternateSitePath(path);
          const lede = zh
            ? `查阅 @openelement/${name} 的公开导入路径、类型签名与源码说明。`
            : `Look up import paths, signatures and source notes for the public @openelement/${name} surface.`;
          const view = referenceHtml(selected, lang);
          const metaLine = zh
            ? `由当前源码生成 · ${SITE_RELEASE}`
            : `Generated from the current source · ${SITE_RELEASE}`;
          const props = propsSource(
            {
              lang,
              path,
              alternate,
              title,
              lede,
              metaLine,
              sectionLabel: zh ? '参考' : 'Reference',
              sectionHref: sectionHref('/reference/element/', lang),
              navGroups: groups,
              headerItems: headerNavItems(lang, path),
              rail: railItems(view.outline, lang),
              showRail: view.outline.length > 0,
              showPager: false,
            },
            { body: view.html },
          );
          const head = pageHead({
            title: headTitle,
            lang,
            description: lede,
            path,
          });
          const file = join(dir, lang + '-' + name + '.tsx');
          await writeServerPageModule(file, {
            componentName: 'ReferencePage',
            imports: [
              "import { trustedHtml } from '@openelement/element';",
              `import DocShell from ${JSON.stringify(moduleSpecifier(file, SITE_HTML))};`,
            ],
            head,
            propsSource: props,
            render: '<DocShell {...props} />',
          });
          routes.push({ path: routePath, moduleId: file });
        }
        const title = zh ? '错误代码' : 'Error codes';
        const routePath = (lang === 'zh' ? '/zh' : '') + '/reference/errors';
        const path = publicUrlPath(routePath);
        const alternate = alternateSitePath(path);
        const lede = zh
          ? 'openElement 构建与运行时错误代码清单。'
          : 'The openElement build and runtime error code reference.';
        const codes = [...new Set([...elementErrors, ...routerErrors])].sort();
        const view = errorsHtml(codes, lang);
        const metaLine = zh
          ? `由当前源码生成 · ${SITE_RELEASE}`
          : `Generated from the current source · ${SITE_RELEASE}`;
        const props = propsSource(
          {
            lang,
            path,
            alternate,
            title,
            lede,
            metaLine,
            sectionLabel: zh ? '参考' : 'Reference',
            sectionHref: sectionHref('/reference/element/', lang),
            navGroups: navGroups(lang, path),
            headerItems: headerNavItems(lang, path),
            rail: railItems(view.outline, lang),
            showRail: view.outline.length > 0,
            showPager: false,
          },
          { body: view.html },
        );
        const head = pageHead({
          title,
          lang,
          description: lede,
          path,
        });
        const errorFile = join(dir, lang + '-errors.tsx');
        await writeServerPageModule(errorFile, {
          componentName: 'ReferencePage',
          imports: [
            "import { trustedHtml } from '@openelement/element';",
            `import DocShell from ${JSON.stringify(moduleSpecifier(errorFile, SITE_HTML))};`,
          ],
          head,
          propsSource: props,
          render: '<DocShell {...props} />',
        });
        routes.push({ path: routePath, moduleId: errorFile });
      }
      return routes;
    },
    async onBuildComplete(_ledger, outDir) {
      await writeFile(
        join(outDir, 'reference-index.json'),
        JSON.stringify(
          { entries, errorCodes: [...new Set([...elementErrors, ...routerErrors])].sort() },
          null,
          2,
        ) + '\n',
      );
      const lines = [
        '# openElement',
        '',
        '## Documentation',
        '',
        '- [Getting started](https://openelement.org/start/getting-started/)',
        '- [Tutorial](https://openelement.org/start/tutorial/)',
        '- [Core: components](https://openelement.org/core/components/)',
        '- [Core: routing](https://openelement.org/core/routing/)',
        '- [Guides: styling and DSD](https://openelement.org/guides/styling/)',
        '- [Guides: forms](https://openelement.org/guides/forms/)',
        '- [Guides: security](https://openelement.org/guides/security/)',
        '- [Guides: deployment and runtimes](https://openelement.org/guides/deployment/)',
        '- [Guides: Lit and standalone interop](https://openelement.org/guides/interop/)',
        '- [Guides: CLI, configuration and testing](https://openelement.org/guides/cli-and-config/)',
        '- [Element API](https://openelement.org/reference/element/)',
        '- [Router API](https://openelement.org/reference/router/)',
        '- [Error codes](https://openelement.org/reference/errors/)',
        '- [中文文档](https://openelement.org/zh/)',
        '',
        '## Public API',
        '',
      ];
      for (const { entry, symbols } of entries) {
        lines.push(
          '### ' + entry,
          '',
          ...symbols.map(
            (symbol) => '- ' + symbol.name + ' — ' + symbol.signature.replace(/\s+/g, ' '),
          ),
          '',
        );
      }
      lines.push(
        '## Error codes',
        '',
        ...[...new Set([...elementErrors, ...routerErrors])].sort().map((code) => '- ' + code),
        '',
      );
      await writeFile(join(outDir, 'llms.txt'), lines.join('\n'));
    },
  };
}
