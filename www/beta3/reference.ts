import ts from 'typescript';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OpenElementAdapter } from '@openelement/router/vite';
import { siteNavigation } from './site.ts';
import { errorCodes as elementErrors } from '@openelement/element';
import { errorCodes as routerErrors } from '@openelement/router';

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

export function siteReference(): OpenElementAdapter {
  let entries: EntryRecord[] = [];
  return {
    name: 'site-reference',
    async virtualRoutes(ctx) {
      entries = readReference();
      const dir = join(ctx.root, '.openElement/site-reference');
      await mkdir(dir, { recursive: true });
      const routes = [];
      const navigation = siteNavigation();
      for (const lang of ['en', 'zh']) {
        for (const name of ['element', 'router']) {
          const selected = entries.filter(
            ({ entry }) =>
              entry === '@openelement/' + name || entry.startsWith('@openelement/' + name + '/'),
          );
          const content = selected
            .map(
              ({ entry, symbols }) =>
                '<section><h2>{' +
                JSON.stringify(entry) +
                '}</h2><ul>' +
                symbols
                  .map(
                    (symbol) =>
                      '<li><h3>{' +
                      JSON.stringify(symbol.name) +
                      '}</h3><pre><code>{' +
                      JSON.stringify(symbol.signature) +
                      '}</code></pre><p>{' +
                      JSON.stringify(symbol.description) +
                      '}</p></li>',
                  )
                  .join('') +
                '</ul></section>',
            )
            .join('');
          const title = name === 'element' ? 'Element' : 'Router';
          const prefix = lang === 'zh' ? '/zh' : '';
          const alternate = (lang === 'zh' ? '' : '/zh') + '/reference/' + name;
          const groups = Map.groupBy(navigation[lang] ?? [], (item) => item.group);
          const nav = [...groups]
            .map(([group, items]) => {
              const links = items
                .map(
                  (item) =>
                    '<a href={' +
                    JSON.stringify(item.href) +
                    '}>{' +
                    JSON.stringify(item.label) +
                    '}</a>',
                )
                .join('');
              const heading = '{' + JSON.stringify(group) + '}';
              return group.startsWith('Beta 2')
                ? '<details><summary>' + heading + '</summary>' + links + '</details>'
                : '<section><h2>' + heading + '</h2>' + links + '</section>';
            })
            .join('');
          const source = [
            "import { definePage } from '@openelement/router';",
            'export function ReferencePage() { return <div class="site-shell"><header><a href="' +
              (prefix || '/') +
              '">OpenElement</a><a href={' +
              JSON.stringify(alternate) +
              '}>{' +
              JSON.stringify(lang === 'zh' ? 'English' : '中文') +
              '}</a><doc-search></doc-search></header><div class="site-grid"><nav aria-label="Documentation">' +
              nav +
              '</nav><main data-pagefind-body=""><h1>{' +
              JSON.stringify(title) +
              '}</h1>' +
              content +
              '</main></div></div>; }',
            'export default definePage(ReferencePage, { head: ' +
              JSON.stringify({ title, lang }) +
              ' });',
          ].join('\n');
          const file = join(dir, lang + '-' + name + '.tsx');
          if ((await readFile(file, 'utf8').catch(() => '')) !== source)
            await writeFile(file, source);
          routes.push({
            path: (lang === 'zh' ? '/zh' : '') + '/reference/' + name,
            moduleId: file,
          });
        }
        const errorFile = join(dir, lang + '-errors.tsx');
        const errorSource = [
          "import { definePage } from '@openelement/router';",
          'export function Errors() { return <main class="home" data-pagefind-body=""><h1>{' +
            JSON.stringify(lang === 'zh' ? '错误代码' : 'Error codes') +
            '}</h1><ul>' +
            [...new Set([...elementErrors, ...routerErrors])]
              .sort()
              .map((code) => '<li><code>{' + JSON.stringify(code) + '}</code></li>')
              .join('') +
            '</ul></main>; }',
          'export default definePage(Errors, { head: ' +
            JSON.stringify({ title: 'Error codes', lang }) +
            ' });',
        ].join('\n');
        if ((await readFile(errorFile, 'utf8').catch(() => '')) !== errorSource)
          await writeFile(errorFile, errorSource);
        routes.push({
          path: (lang === 'zh' ? '/zh' : '') + '/reference/errors',
          moduleId: errorFile,
        });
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
