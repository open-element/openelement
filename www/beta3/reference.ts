import ts from 'typescript';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import { alternateSitePath, isZhLang, sectionHref, type NavItem } from './navigation.ts';
import { renderDocShell } from './site-html.ts';
import { siteNavigation } from './site.ts';
import { errorCodes as elementErrors } from '@openelement/element';
import { errorCodes as routerErrors } from '@openelement/router';

const root = fileURLToPath(new URL('./', import.meta.url));
const HTML_PAGE = join(root, 'components/html-page.tsx');
const ORIGIN = 'https://openelement.org';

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

function referenceHtml(selected: EntryRecord[]): string {
  return selected
    .map(
      ({ entry, symbols }) =>
        '<section><h2>' +
        escapeHtml(entry) +
        '</h2>' +
        (symbols.length
          ? '<ul class="oe-reference-list">' +
            symbols
              .map(
                (symbol) =>
                  '<li><h3>' +
                  escapeHtml(symbol.name) +
                  '</h3><pre><code>' +
                  escapeHtml(symbol.signature) +
                  '</code></pre>' +
                  (symbol.description ? '<p>' + escapeHtml(symbol.description) + '</p>' : '') +
                  '</li>',
              )
              .join('') +
            '</ul>'
          : '<p>No public symbols are listed.</p>') +
        '</section>',
    )
    .join('');
}

function writeModule(
  moduleId: string,
  data: Record<string, unknown>,
  head: Record<string, unknown>,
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
        const groups = navGroups(lang);
        for (const name of ['element', 'router']) {
          const selected = entries.filter(
            ({ entry }) =>
              entry === '@openelement/' + name || entry.startsWith('@openelement/' + name + '/'),
          );
          const title = name === 'element' ? 'Element' : 'Router';
          const path = (lang === 'zh' ? '/zh' : '') + '/reference/' + name;
          const alternate = alternateSitePath(path);
          const body = renderDocShell({
            lang,
            path,
            alternate,
            title,
            sectionLabel: isZhLang(lang) ? '参考' : 'Reference',
            sectionHref: sectionHref('/reference/element', lang),
            navGroups: groups,
            html: referenceHtml(selected),
          });
          const data = { body };
          const head = {
            title,
            lang,
            description:
              lang === 'zh'
                ? `${title} 公开 API 参考，由当前源码生成的类型签名。`
                : `${title} public API reference generated from the current source.`,
            canonical: ORIGIN + path,
            alternates: [{ href: ORIGIN + alternate, hreflang: lang === 'zh' ? 'en' : 'zh-CN' }],
          };
          const file = join(dir, lang + '-' + name + '.tsx');
          await writeModule(file, data, head);
          routes.push({ path, moduleId: file });
        }
        const title = lang === 'zh' ? '错误代码' : 'Error codes';
        const path = (lang === 'zh' ? '/zh' : '') + '/reference/errors';
        const alternate = alternateSitePath(path);
        const codes = [...new Set([...elementErrors, ...routerErrors])].sort();
        const body = renderDocShell({
          lang,
          path,
          alternate,
          title,
          sectionLabel: isZhLang(lang) ? '参考' : 'Reference',
          sectionHref: sectionHref('/reference/element', lang),
          navGroups: groups,
          html:
            '<ul>' + codes.map((code) => '<li><code>' + code + '</code></li>').join('') + '</ul>',
        });
        const data = { body };
        const head = {
          title,
          lang,
          description:
            lang === 'zh'
              ? 'openElement 构建与运行时错误代码清单。'
              : 'The openElement build and runtime error code reference.',
          canonical: ORIGIN + path,
          alternates: [{ href: ORIGIN + alternate, hreflang: lang === 'zh' ? 'en' : 'zh-CN' }],
        };
        const errorFile = join(dir, lang + '-errors.tsx');
        await writeModule(errorFile, data, head);
        routes.push({ path, moduleId: errorFile });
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
      const lines = ['# OpenElement', '', '## Public API', ''];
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
