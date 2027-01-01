import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { init, parse as parseModule } from 'es-module-lexer';
import { parse as parseHtml, type DefaultTreeAdapterTypes } from 'parse5';
import type { BuildLedger } from '../adapter.ts';

type Node = DefaultTreeAdapterTypes.Node;
const origin = 'https://open-element.invalid';

/**
 * Deployment base (`config.base`): either a path prefix (`/sub/`) or an
 * absolute URL (`https://cdn.example/sub/`). Emitted HTML declares assets
 * under this prefix while the files live at the root of `outDir`, so every
 * same-build URL must lose the prefix before the output-relative lookup.
 */
function normalizeBase(base: string | undefined): { origin?: string; pathname: string } {
  const raw = base && base.trim() ? base.trim() : '/';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      return {
        origin: url.origin,
        pathname: url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`,
      };
    } catch {
      return { pathname: '/' };
    }
  }
  const pathname = raw.startsWith('/') ? raw : `/${raw}`;
  return { pathname: pathname.endsWith('/') ? pathname : `${pathname}/` };
}

/**
 * Measure the emitted document and the statically discoverable browser module
 * graph.
 *
 * The initial graph is every module the document declares eagerly: module
 * `<script src>` roots, inline module script code, and
 * `<link rel="modulepreload" href>` roots, each followed through its static
 * import closure (a URL is counted once no matter how many roots or preloads
 * name it). Dynamic `import()` targets are not initial; they extend
 * `reachableJavascriptBytes` only. Missing files, external/bare specifiers,
 * unparseable modules and non-literal dynamic imports are recorded in
 * `unresolvedScripts` instead of silently contributing zero.
 */
export async function createBuildLedger(
  pages: readonly { path: string; html: string }[],
  assets: readonly { fileName: string; source: string | Uint8Array; sizeBytes: number }[],
  outDir: string,
  base: string = '/',
): Promise<BuildLedger> {
  await init;
  const baseInfo = normalizeBase(base);
  const measured = pages.map(({ path, html }) => {
    const document = parseHtml(html);
    let domNodes = 0;
    const scripts: { url?: string; code?: string }[] = [];
    const modulepreloads: string[] = [];
    function visit(node: Node): void {
      domNodes++;
      if ('tagName' in node && node.tagName === 'script') {
        const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));
        const type = (attrs.get('type') ?? '').toLowerCase();
        if (['', 'module', 'text/javascript', 'application/javascript'].includes(type)) {
          if (attrs.has('src')) scripts.push({ url: attrs.get('src')! });
          else
            scripts.push({
              code: node.childNodes
                .map((child) => (child.nodeName === '#text' && 'value' in child ? child.value : ''))
                .join(''),
            });
        }
      }
      if ('tagName' in node && node.tagName === 'link') {
        const attrs = new Map(node.attrs.map(({ name, value }) => [name, value]));
        const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        const href = attrs.get('href');
        if (rel.includes('modulepreload') && href !== undefined && href.trim() !== '') {
          modulepreloads.push(href);
        }
      }
      if ('childNodes' in node) for (const child of node.childNodes) visit(child);
      if ('tagName' in node && node.tagName === 'template' && 'content' in node)
        visit(node.content);
    }
    visit(document);
    const unresolved = new Set<string>();
    const initial = new Map<string, string>();
    const reachable = new Map<string, string>();
    function walk(code: string, url: string, deferred: boolean): void {
      const graph = deferred ? reachable : initial;
      if (graph.has(url)) return;
      graph.set(url, code);
      if (!deferred) reachable.set(url, code);
      let imports: ReturnType<typeof parseModule>[0];
      try {
        [imports] = parseModule(code, url);
      } catch {
        unresolved.add(url + ' (unparseable)');
        return;
      }
      for (const item of imports) {
        if (item.d === -2) continue;
        if (!item.n) {
          unresolved.add(url + ' (dynamic import)');
          continue;
        }
        if (!item.n.startsWith('.') && !item.n.startsWith('/') && !/^https?:/.test(item.n)) {
          unresolved.add(item.n);
          continue;
        }
        load(item.n, url, deferred || item.d >= 0);
      }
    }
    function load(specifier: string, from: string, deferred: boolean): void {
      let url: URL;
      try {
        url = new URL(specifier, origin + from);
      } catch {
        unresolved.add(specifier);
        return;
      }
      const sameOrigin =
        url.origin === origin || (baseInfo.origin !== undefined && url.origin === baseInfo.origin);
      if (!sameOrigin) {
        unresolved.add(url.href);
        return;
      }
      const key = url.pathname + url.search;
      if ((deferred ? reachable : initial).has(key)) return;
      let outputPath = url.pathname;
      if (baseInfo.pathname !== '/') {
        if (outputPath === baseInfo.pathname.slice(0, -1)) outputPath = '/';
        else if (outputPath.startsWith(baseInfo.pathname)) {
          outputPath = '/' + outputPath.slice(baseInfo.pathname.length);
        }
      }
      let file: string;
      try {
        file = resolve(outDir, '.' + decodeURIComponent(outputPath));
        const rel = relative(outDir, file);
        if (rel.startsWith('..') || isAbsolute(rel)) throw Error('Outside output');
        walk(readFileSync(file, 'utf8'), key, deferred);
      } catch {
        unresolved.add(key);
      }
    }
    for (const [index, script] of scripts.entries()) {
      if (script.url !== undefined) load(script.url, path, false);
      else walk(script.code ?? '', path + '#inline-' + index, false);
    }
    for (const href of modulepreloads) load(href, path, false);
    const bytes = (value: string) => Buffer.byteLength(value);
    const sum = (values: Iterable<string>, size: (value: string) => number) =>
      [...values].reduce((total, value) => total + size(value), 0);
    return Object.freeze({
      path,
      htmlBytes: bytes(html),
      htmlGzipBytes: gzipSync(html).length,
      domNodes,
      javascriptBytes: sum(initial.values(), bytes),
      javascriptGzipBytes: sum(initial.values(), (code) => gzipSync(code).length),
      reachableJavascriptBytes: sum(reachable.values(), bytes),
      unresolvedScripts: Object.freeze(Array.from(unresolved).toSorted()),
    });
  });
  return Object.freeze({
    version: 1 as const,
    pages: Object.freeze(measured),
    assets: Object.freeze(
      assets.map((asset) =>
        Object.freeze({
          path: asset.fileName,
          bytes: asset.sizeBytes,
          gzipBytes: gzipSync(asset.source).length,
        }),
      ),
    ),
  });
}
