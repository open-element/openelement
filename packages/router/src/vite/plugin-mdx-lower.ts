/**
 * @openelement/router — MDX lowering (loaded lazily by plugin-mdx.ts).
 *
 * This module top-level-imports the optional `marked` peer, so plugin-mdx.ts
 * dynamic-imports it only when an `.mdx` route is actually transformed —
 * consumers without MDX pages never resolve `marked` (see plugin-mdx.ts for
 * the fail-closed install guidance).
 *
 * MDX/static content is lowered to a compiled page program at build time —
 * there is no runtime VNode path. The MDX contract is the
 * STATIC MARKDOWN subset (headings, paragraphs, emphasis/strong/delete,
 * links, images, lists, code, blockquotes, hr): raw HTML blocks, JSX
 * expressions, ESM import/export and component usage inside .mdx fail closed
 * with a source-located build error.
 */

import { marked } from 'marked';
import { normalizeSeparators, pathToTagName } from '@openelement/element/build-utils';
import { buildError, MdxErrorCode } from '../internal/error-codes.ts';
import { basename, isAbsolute, relative, resolve } from 'pathe';
import { validateSafeUrl } from './head-injection.ts';

/** Quote one text run as a JSX expression container (`{"..."}`). */
function jsxText(value: string): string {
  return `{${JSON.stringify(value)}}`;
}

function failMdx(filePath: string, reason: string): never {
  throw buildError(
    MdxErrorCode.STATIC_CONTRACT,
    `[openElement] MDX page ${filePath}: ${reason}. ` +
      'The MDX contract is the static Markdown subset — raw HTML, JSX ' +
      'expressions and ESM statements are outside it; move ' +
      'interactive content into a compiled element.',
  );
}

type MarkedToken = {
  type: string;
  text?: string;
  href?: string;
  title?: string | null;
  depth?: number;
  ordered?: boolean;
  lang?: string;
  tokens?: MarkedToken[];
  items?: MarkedToken[];
};

/** Inline token list -> JSX children source (static text/elements only). */
function inlineToJsx(tokens: MarkedToken[] | undefined, filePath: string): string {
  if (!tokens) return '';
  let out = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'text':
      case 'escape':
        out += jsxText(token.text ?? '');
        break;
      case 'strong':
        out += `<strong>${inlineToJsx(token.tokens, filePath)}</strong>`;
        break;
      case 'em':
        out += `<em>${inlineToJsx(token.tokens, filePath)}</em>`;
        break;
      case 'del':
        out += `<del>${inlineToJsx(token.tokens, filePath)}</del>`;
        break;
      case 'codespan':
        out += `<code>${jsxText(token.text ?? '')}</code>`;
        break;
      case 'link': {
        const href = token.href ?? '';
        // Same canonical validator as head-injection.ts: blocks
        // javascript:/data:/vbscript:/file: after control-char stripping and
        // percent-decoding — a local regex would drift from it.
        try {
          validateSafeUrl(href, 'MDX link');
        } catch (error) {
          failMdx(filePath, error instanceof Error ? error.message : String(error));
        }
        const title = token.title ? ` title=${JSON.stringify(token.title)}` : '';
        out += `<a href=${JSON.stringify(href)}${title}>${inlineToJsx(token.tokens, filePath)}</a>`;
        break;
      }
      case 'image':
        out += `<img src=${JSON.stringify(token.href ?? '')} alt=${JSON.stringify(
          token.text ?? '',
        )} />`;
        break;
      case 'br':
        out += '<br />';
        break;
      case 'html':
        failMdx(filePath, 'raw HTML blocks/inline HTML are outside the static subset');
        break;
      default:
        failMdx(filePath, `unsupported inline token "${token.type}"`);
    }
  }
  return out;
}

/** Block token list -> JSX children source. */
function blockToJsx(tokens: MarkedToken[], filePath: string): string {
  let out = '';
  for (const token of tokens) {
    switch (token.type) {
      case 'space':
        break;
      case 'heading': {
        const depth = Math.min(Math.max(token.depth ?? 1, 1), 6);
        out += `<h${depth}>${inlineToJsx(token.tokens, filePath)}</h${depth}>`;
        break;
      }
      case 'paragraph':
        out += `<p>${inlineToJsx(token.tokens, filePath)}</p>`;
        break;
      case 'text':
        out += jsxText(token.text ?? '');
        break;
      case 'blockquote':
        out += `<blockquote>${blockToJsx(token.tokens ?? [], filePath)}</blockquote>`;
        break;
      case 'list': {
        const tag = token.ordered ? 'ol' : 'ul';
        const items = (token.items ?? []).map((item) => {
          if (item.type !== 'list_item') failMdx(filePath, 'unsupported list item');
          // List items mix inline text and nested blocks; marked nests the
          // inline content in item.tokens (text tokens carry inline tokens).
          let body = '';
          for (const child of item.tokens ?? []) {
            if (child.type === 'text' && child.tokens) body += inlineToJsx(child.tokens, filePath);
            else body += blockToJsx([child], filePath);
          }
          return `<li>${body}</li>`;
        });
        out += `<${tag}>${items.join('')}</${tag}>`;
        break;
      }
      case 'code': {
        const lang = token.lang ? ` class=${JSON.stringify(`language-${token.lang}`)}` : '';
        out += `<pre><code${lang}>${jsxText(token.text ?? '')}</code></pre>`;
        break;
      }
      case 'hr':
        out += '<hr />';
        break;
      case 'html':
        failMdx(filePath, 'raw HTML blocks are outside the static subset');
        break;
      default:
        failMdx(filePath, `unsupported block token "${token.type}"`);
    }
  }
  return out;
}

function pascalCase(stem: string): string {
  const parts = stem.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const name = parts.map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join('');
  return name.length > 0 && /^[A-Za-z]/.test(name) ? name : 'MdxPage';
}

/**
 * The routes dir a route-relative tag derives from, anchored explicitly.
 *
 * The anchor is the RESOLVED project root the host owns (Vite's
 * `configResolved` root, OR the SSG build root) — never `process.cwd()`: a
 * host may legitimately keep its cwd outside the project (a child dev server,
 * a tool that never chdirs), and anchoring there reduced a nested route's
 * `guide/getting-started.mdx` to its basename tag (`getting-started`) while the
 * generated entry registered the path-derived tag (`guide-getting-started`) —
 * a request-time 500 with no generated server renderer for the registered tag.
 *
 * An ABSOLUTE routesDir needs no anchor and is used as given. A RELATIVE one
 * with no project root FAILS CLOSED: there is no cwd fallback, because a wrong
 * anchor silently compiles a different tag instead of reporting the defect.
 */
function routeRelativePath(filePath: string, routesDir: string, projectRoot?: string): string {
  if (isAbsolute(routesDir)) return relative(routesDir, filePath);
  if (projectRoot === undefined) {
    // Host-invariant failure, not an authored-content one: no coded MDX dialect
    // applies, exactly like the scan's "requires the build resolver" refusal.
    throw new Error(
      `[openElement] MDX page ${filePath}: the relative routesDir "${routesDir}" needs the ` +
        'resolved project root (Vite’s configResolved root) to derive its route-relative tag. ' +
        'The MDX lowering never falls back to process.cwd(): a host whose cwd is not the ' +
        'project would compile a different tag than the generated entry registers.',
    );
  }
  return relative(resolve(projectRoot, routesDir), filePath);
}

/**
 * Lower one .mdx source to the canonical compiled page module source (TSX).
 * The result is compiled by the standard open:core transform — this function
 * never evaluates page code and never emits a runtime JSX path.
 *
 * `projectRoot` is the host's resolved project root (see `routeRelativePath`);
 * it is required whenever `routesDir` is relative.
 */
export function mdxToCompiledPageSource(
  source: string,
  filePath: string,
  routesDir?: string,
  projectRoot?: string,
): string {
  // ESM statements are outside the static subset — a Markdown page never
  // starts a line with import/export; MDX component files do.
  if (/^\s*(import|export)\s/m.test(source)) {
    failMdx(filePath, 'import/export statements are outside the static subset');
  }
  const tokens = marked.lexer(source) as MarkedToken[];
  const body = blockToJsx(tokens, filePath);

  // The compiled tag must equal the entry's path-derived registration tag:
  // derive it from the route-file-relative path exactly like the scanner.
  let tag: string;
  if (routesDir) {
    const relativePath = routeRelativePath(filePath, routesDir, projectRoot);
    tag = relativePath.startsWith('..')
      ? pathToTagName(basename(filePath.replaceAll('\\', '/')))
      : pathToTagName(normalizeSeparators(relativePath));
  } else {
    tag = pathToTagName(basename(filePath.replaceAll('\\', '/')));
  }
  if (!tag) failMdx(filePath, 'could not derive a custom-element tag from the file path');

  const componentName = pascalCase(tag);
  // The GENERATED lane (Alpha16 retired the class lane). The sidecar pins the tag
  // the route scanner derives from this same path, so registration and compilation
  // cannot disagree; `root: 'shadow'` is the generated spelling of the class form's
  // `shadow-open` and is required for a page ROOT — classification needs the
  // compiler-emitted DSD host producer, and a light root has none.
  return [
    // Explicit pragma: the lowered module is JSX and the fixture build may not carry
    // the host's automatic-runtime config for a VIRTUAL module id.
    '/** @jsxImportSource @openelement/element */',
    "import { defineIslandConfig } from '@openelement/router';",
    '',
    `export const openElement = defineIslandConfig({ tag: '${tag}', root: 'shadow' });`,
    `export default function ${componentName}() {`,
    '  return (',
    '    <main>',
    `      ${body}`,
    '    </main>',
    '  );',
    '}',
    '',
  ].join('\n');
}
