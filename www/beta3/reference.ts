import ts from 'typescript';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import {
  alternateSitePath,
  isZhLang,
  publicUrlPath,
  sectionHref,
  type NavItem,
} from './navigation.ts';
import { pageHead } from './head.ts';
import { renderDocShell, type OutlineItem } from './site-html.ts';
import { siteNavigation } from './site.ts';
import { errorCodes as elementErrors } from '@openelement/element';
import { errorCodes as routerErrors } from '@openelement/router';

const root = fileURLToPath(new URL('./', import.meta.url));
const HTML_PAGE = join(root, 'components/html-page.tsx');

const entries = new Set([
  '@openelement/element',
  '@openelement/element/html',
  '@openelement/element/vite',
  '@openelement/element/package',
  '@openelement/router',
  '@openelement/router/vite',
  '@openelement/router/client',
  '@openelement/router/http',
  '@openelement/router/middleware',
]);
const rootNames: Record<string, Set<string>> = {
  '@openelement/element': new Set([
    'signal',
    'computed',
    'effect',
    'batch',
    'untrack',
    'defineElement',
    'trustedHtml',
    'createContext',
    'provideContext',
    'useContext',
    'attachContextProvider',
    'onConnect',
    'onDispose',
    'onError',
    'onPropertyChange',
    'ref',
    'useHost',
    'setErrorTelemetryHook',
    'OpenElementError',
    'RootMode',
    'HydrationStrategy',
    'DefineElementOptions',
    'errorCodes',
  ]),
  '@openelement/router': new Set([
    'Form',
    'redirect',
    'fail',
    'notFound',
    'json',
    'PageProps',
    'LoaderContext',
    'ActionContext',
    'RouteRequestContext',
    'ActionData',
    'LoaderData',
    'errorCodes',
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
  const file = fileURLToPath(new URL('./reference-entry.ts', import.meta.url));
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
    if (!entries.has(entry)) continue;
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
  return records;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/^@openelement\//, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function moduleSpecifier(fromFile: string, toFile: string): string {
  const path = relative(dirname(fromFile), toFile).split(sep).join('/');
  return path.startsWith('.') ? path : './' + path;
}

function navGroups(lang: string): { group: string; items: NavItem[] }[] {
  const groups = new Map<string, NavItem[]>();
  for (const item of siteNavigation()[lang] ?? []) {
    const list = groups.get(item.group) ?? [];
    list.push({ group: item.group, label: item.label, href: item.href });
    groups.set(item.group, list);
  }
  return [...groups].map(([group, items]) => ({ group, items }));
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
    .map(({ entry }) => '<a href="#api-' + slug(entry) + '">' + escapeHtml(entry) + '</a>')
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
      return (
        '<section class="oe-ref-entry" id="api-' +
        slug(entry) +
        '" data-ref-entry>' +
        '<h2>' +
        escapeHtml(entry) +
        '</h2>' +
        (symbols.length
          ? '<ul class="oe-reference-list">' +
            symbols
              .map((symbol, index) => {
                const id = symbolIds[index]!;
                return (
                  '<li class="oe-ref-item" data-symbol="' +
                  escapeHtml(symbol.name.toLowerCase()) +
                  '"><h3 id="' +
                  id +
                  '">' +
                  escapeHtml(symbol.name) +
                  '</h3><pre tabindex="0" role="region" aria-label="' +
                  escapeHtml(entry + ' — ' + symbol.name + ' (' + (index + 1) + ')') +
                  '"><code>' +
                  escapeHtml(symbol.signature) +
                  '</code></pre>' +
                  (symbol.description ? '<p>' + escapeHtml(symbol.description) + '</p>' : '') +
                  '</li>'
                );
              })
              .join('') +
            '</ul>'
          : '<p class="oe-ref-empty">' +
            (zh ? '没有列出公开符号。' : 'No public symbols are listed.') +
            '</p>') +
        '</section>'
      );
    })
    .join('');
  const filter =
    '<div class="oe-ref-filter" data-ref-filter hidden>' +
    '<label for="ref-filter">' +
    (zh ? '查找导出符号' : 'Find an exported symbol') +
    '</label>' +
    '<input id="ref-filter" type="search" autocomplete="off" placeholder="' +
    (zh ? '例如 defineElement' : 'e.g. defineElement') +
    '" data-ref-input>' +
    '<p class="oe-ref-status" role="status" aria-live="polite" data-ref-status></p>' +
    '</div>';
  return {
    html:
      '<div class="oe-reference" data-reference>' +
      filter +
      '<nav class="oe-ref-jumps" aria-label="' +
      (zh ? '包' : 'Packages') +
      '">' +
      jumps +
      '</nav>' +
      sections +
      '</div>',
    outline,
  };
}

function errorGroup(code: string): string {
  const match = /^OE[-_]([A-Z]+)/.exec(code);
  return match ? 'OE-' + match[1] : code.split('_')[0] || 'Other';
}

function errorsHtml(codes: readonly string[], lang: string): ReferenceView {
  const zh = isZhLang(lang);
  const groups = new Map<string, string[]>();
  for (const code of codes) {
    const key = errorGroup(code);
    const list = groups.get(key) ?? [];
    list.push(code);
    groups.set(key, list);
  }
  const sorted = [...groups].sort(([a], [b]) => a.localeCompare(b));
  const outline: OutlineItem[] = sorted.map(([key]) => ({
    id: 'errors-' + slug(key),
    label: key,
    level: 2,
  }));
  const sections = sorted
    .map(
      ([key, list]) =>
        '<section class="oe-ref-entry" id="errors-' +
        slug(key) +
        '"><h2>' +
        escapeHtml(key) +
        '</h2><ul class="oe-error-list">' +
        list.map((code) => '<li><code>' + escapeHtml(code) + '</code></li>').join('') +
        '</ul></section>',
    )
    .join('');
  return {
    html:
      '<div class="oe-reference" data-reference>' +
      '<p class="oe-ref-intro">' +
      (zh
        ? 'Element 与 Router 在构建期和运行期发出的错误代码。'
        : 'Error codes emitted by Element and Router at build time and at runtime.') +
      '</p>' +
      sections +
      '</div>',
    outline,
  };
}

function writeModule(
  moduleId: string,
  data: Record<string, unknown>,
  head: unknown,
): Promise<void> {
  const { body } = data as { body: string };
  const source = [
    "import { trustedHtml } from '@openelement/element';",
    'import HtmlPage from ' + JSON.stringify(moduleSpecifier(moduleId, HTML_PAGE)) + ';',
    'export const head = ' + JSON.stringify(head) + ';',
    'export default function ReferencePage() {',
    '  const props = { body: trustedHtml(' + JSON.stringify(body) + ') };',
    '  return <HtmlPage {...props} />;',
    '}',
    '',
  ].join('\n');
  return readFile(moduleId, 'utf8')
    .then((previous) => (previous === source ? undefined : writeFile(moduleId, source)))
    .catch(() => writeFile(moduleId, source));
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
        const groups = navGroups(lang);
        for (const name of ['element', 'router']) {
          const selected = entries.filter(
            ({ entry }) =>
              entry === '@openelement/' + name || entry.startsWith('@openelement/' + name + '/'),
          );
          const title = name === 'element' ? 'Element API' : 'Router API';
          const routePath = (lang === 'zh' ? '/zh' : '') + '/reference/' + name;
          const path = publicUrlPath(routePath);
          const alternate = alternateSitePath(path);
          const lede = zh
            ? `查阅 @openelement/${name} 的公开导入路径、类型签名与源码说明。`
            : `Look up import paths, signatures and source notes for the public @openelement/${name} surface.`;
          const view = referenceHtml(selected, lang);
          const body = renderDocShell({
            lang,
            path,
            alternate,
            title,
            lede,
            metaLine: zh
              ? '由当前源码生成 · 1.0.0-beta.3'
              : 'Generated from the current source · 1.0.0-beta.3',
            sectionLabel: zh ? '参考' : 'Reference',
            sectionHref: sectionHref('/reference/element/', lang),
            navGroups: groups,
            html: view.html,
            outline: view.outline,
          });
          const data = { body };
          const head = pageHead({
            title,
            lang,
            description: lede,
            path,
          });
          const file = join(dir, lang + '-' + name + '.tsx');
          await writeModule(file, data, head);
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
        const body = renderDocShell({
          lang,
          path,
          alternate,
          title,
          lede,
          metaLine: zh
            ? '由当前源码生成 · 1.0.0-beta.3'
            : 'Generated from the current source · 1.0.0-beta.3',
          sectionLabel: zh ? '参考' : 'Reference',
          sectionHref: sectionHref('/reference/element/', lang),
          navGroups: groups,
          html: view.html,
          outline: view.outline,
        });
        const data = { body };
        const head = pageHead({
          title,
          lang,
          description: lede,
          path,
        });
        const errorFile = join(dir, lang + '-errors.tsx');
        await writeModule(errorFile, data, head);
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
        '# OpenElement',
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
        '- [Migrate from Beta 2](https://openelement.org/guides/migration/)',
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
