/**
 * @openelement/router — open:mdx plugin.
 *
 * MDX/static content is lowered to a compiled page program at build time —
 * there is no runtime VNode path: a `.mdx` module resolves to a
 * virtual `.tsx` module carrying an `@element(...)` class whose render() holds
 * the page markup as a fully static compiled template, then runs through the
 * standard open:core compiled-element transform.
 *
 * The MDX contract is the STATIC MARKDOWN subset (headings, paragraphs,
 * emphasis/strong/delete, links, images, lists, code, blockquotes, hr):
 * raw HTML blocks, JSX expressions, ESM import/export and component usage
 * inside .mdx fail closed with a source-located build error. Interactive
 * content moves into compiled elements composed by the page.
 *
 * `marked` is an OPTIONAL peer of @openelement/router: only consumers with
 * `.mdx` routes need it. The lowering module (plugin-mdx-lower.ts) imports
 * `marked` at top level, so it is loaded lazily on the first `.mdx` transform
 * — consumers without MDX pages never resolve the package, and an MDX page
 * without `marked` installed fails closed with install guidance.
 */

import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import { buildError, MdxErrorCode } from '../internal/error-codes.ts';
import { publishMdxScanLowering } from './plugin-mdx-scan-hook.ts';

/** Options for the `.mdx` route plugin ({@linkcode mdxPlugin}). */
export interface OpenMdxPluginOptions {
  /**
   * Routes directory (as configured in openElement()). The compiled page tag
   * derives from the route-file-relative path so the generated entry's
   * path-derived registration tag matches the program tag.
   */
  routesDir?: string;
}

const VIRTUAL_PREFIX = '\0open-mdx:';
const VIRTUAL_SUFFIX = '.tsx';

type LowerModule = typeof import('./plugin-mdx-lower.ts');

let lowerPromise: Promise<LowerModule> | undefined;

/**
 * The ONE loader for the lowering module. Single-flight, and the single owner
 * of the optional-peer diagnostic: a graph that never meets an `.mdx` route
 * must never resolve this module — or the `marked` peer it imports at top
 * level. The declared-tag scan reaches the lowering through the slot this
 * plugin publishes (plugin-mdx-scan-hook.ts), so no config-load path can pull
 * the peer into a marked-less app, and the bundled ./vite entry never gains
 * the in-package dynamic import that makes rolldown ship a chunk-loading
 * runtime (both measured 2026-11-24 in gate:packed's starter leg).
 */
function loadLower(): Promise<LowerModule> {
  lowerPromise ??= import('./plugin-mdx-lower.ts').catch((cause: unknown) => {
    if (cause instanceof Error && /marked/.test(cause.message)) {
      throw buildError(
        MdxErrorCode.OPTIONAL_PEER_MISSING,
        '[openElement] MDX routes require the optional peer dependency "marked" ' +
          '(declared by @openelement/router). Install it into your app: ' +
          '`npm install --save-dev marked` (or add "marked" to your dependencies).',
        { cause },
      );
    }
    throw cause;
  });
  return lowerPromise;
}

/** Vite plugin compiling `.mdx` route files into compiled page modules. */
export function mdxPlugin(options: OpenMdxPluginOptions = {}): Plugin {
  /**
   * The project root Vite RESOLVED for this run (`configResolved`'s
   * `config.root`), captured here so the route-relative tag derives from the
   * project and never from `process.cwd()`. A host may legitimately keep its
   * cwd outside the project (a child dev server, a tool that never chdirs);
   * anchoring there lowered a nested route under its basename tag while the
   * generated entry registered the path-derived one — a request-time 500.
   *
   * This is deliberately NOT a public option: the plugin runs inside Vite, so
   * the lifecycle already owns the fact, and both real registrations
   * (`vite/plugin.ts` and the SSG build's inline plugin list) resolve a config.
   * A test or host that invokes the transform without config resolution still
   * fails closed in the lowering when it needs the anchor.
   */
  let projectRoot: string | undefined;

  // The factory is the ONE publisher of the lowering slot: composing this
  // plugin is the build's statement that MDX routes exist, and the
  // declared-tag scan lowers its `.mdx` rows through this slot instead of a
  // static edge (the edge would put the in-package dynamic import on the
  // bundled ./vite graph and make rolldown ship its chunk runtime — measured
  // 2026-11-24). A build without this plugin leaves the slot empty and the
  // scan reports its `.mdx` rows, never resolving `marked`.
  publishMdxScanLowering(async (source, file, routesDir) => {
    const { mdxToCompiledPageSource } = await loadLower();
    return mdxToCompiledPageSource(source, file, routesDir ?? options.routesDir, projectRoot);
  });
  return {
    name: 'open:mdx',
    enforce: 'pre',

    configResolved(config) {
      // The ONLY writer of this plugin's root: Vite's resolved config root.
      projectRoot = config.root;
    },

    async resolveId(id, importer) {
      if (!id.endsWith('.mdx')) return null;
      // Resolve to the real file first, then remap to a virtual .tsx module so
      // the compiled-element transform (and oxc's TS stripping) apply.
      const resolved = await this.resolve(id, importer, { skipSelf: true });
      if (!resolved) return null;
      return `${VIRTUAL_PREFIX}${resolved.id}${VIRTUAL_SUFFIX}`;
    },

    async load(id) {
      if (!id.startsWith(VIRTUAL_PREFIX) || !id.endsWith(VIRTUAL_SUFFIX)) return null;
      const filePath = id.slice(VIRTUAL_PREFIX.length, -VIRTUAL_SUFFIX.length);
      try {
        return await readFile(filePath, 'utf8');
      } catch {
        throw buildError(
          MdxErrorCode.PAGE_UNREADABLE,
          `[openElement] Unable to read MDX page: ${filePath}`,
        );
      }
    },

    async transform(code, id) {
      if (!id.startsWith(VIRTUAL_PREFIX) || !id.endsWith(VIRTUAL_SUFFIX)) return null;
      const filePath = id.slice(VIRTUAL_PREFIX.length, -VIRTUAL_SUFFIX.length);
      const { mdxToCompiledPageSource } = await loadLower();
      const tsx = mdxToCompiledPageSource(code, filePath, options.routesDir, projectRoot);
      // Hand the compiled page module source to the standard pipeline: the
      // open:core transform hook compiles it (id ends in .tsx and carries a
      // real @element decorator application).
      return { code: tsx };
    },
  };
}
