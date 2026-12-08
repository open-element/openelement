/**
 * consumer-packaged-starter-build.ts — the real SSG build and build-artifact
 * assertions of the packed-artifact starter consumer walkthrough
 * (tools/release/consumer-packaged-starter.ts).
 *
 * Runs the starter's own `build` script against the packed adapter and
 * asserts the emitted request-time server entry, the structured build
 * manifest (3 page routes + 1 API route, no page errors), the prerendered
 * index/about pages and the public asset copy; the generated SSR bundle must
 * import only the starter's product dependency surface.
 */

import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { attributeValue, findTagsNamed } from '../lib/built-html.ts';
import { runConsumer } from './consumer-packaged-shared.ts';
import { BUILD_TIMEOUT_MS } from './consumer-packaged-starter-constants.ts';
import { findMissingGeneratedImports } from './consumer-packaged-starter-boundary.ts';

/** See the file header; runs and asserts the packed starter build. */
export async function runPackedStarterBuild(
  starter: string,
  generatedDependencies: Record<string, string>,
): Promise<void> {
  // Lifecycle leg 4 — build: the packed starter must run the real SSG build.
  const build = await runConsumer('pnpm', ['run', 'build'], starter, {
    timeoutMs: BUILD_TIMEOUT_MS,
  });
  if (!build.success) throw new Error(`Packed starter SSG build failed:\n${build.output}`);

  // A green exit alone is not enough: the packed starter must actually emit
  // the request-time server entry. The starter's /404 route renders
  // request-time, so a build that skips the server bundle would silently drop
  // it.
  const serverEntry = join(starter, 'dist', 'server', 'index.js');
  if (!existsSync(serverEntry)) {
    throw new Error(
      `Packed starter SSG build emitted no request-time server entry: ${serverEntry}`,
    );
  }

  // Structured build manifest: the packed build must report the showcase
  // route surface (#1530) — index and the zero-JS About page as pages plus
  // the styled 404 (#923); /api/ping as the one API route — with no per-page
  // errors.
  const buildEvidencePath = join(starter, '.openElement', 'build-artifacts.json');
  if (!existsSync(buildEvidencePath)) {
    throw new Error('Packed starter build emitted no structured build manifest.');
  }
  const buildEvidence = JSON.parse(await readFile(buildEvidencePath, 'utf8')) as {
    success?: boolean;
    manifest?: { routes?: Array<{ kind?: string; path?: string }> };
    pages?: Array<{ path?: string; errors?: string[] }>;
  };
  const manifestRoutes = buildEvidence.manifest?.routes ?? [];
  const pageRoutes = manifestRoutes.filter((route) => route.kind === 'page');
  const apiRoutes = manifestRoutes.filter((route) => route.kind === 'api');
  if (
    buildEvidence.success !== true ||
    pageRoutes.length !== 3 ||
    apiRoutes.length !== 1 ||
    (buildEvidence.pages ?? []).some((page) => (page.errors?.length ?? 0) > 0)
  ) {
    throw new Error(
      'Packed starter structured build manifest did not contain the expected page/API surface:\n' +
        JSON.stringify(buildEvidence, null, 2),
    );
  }

  // Prerendered output: the static home and the zero-JS About page must be
  // prerendered, and the public asset must be copied.
  const indexHtmlPath = join(starter, 'dist', 'index.html');
  if (!existsSync(indexHtmlPath)) {
    throw new Error('Packed starter build emitted no prerendered dist/index.html');
  }
  const indexHtml = await readFile(indexHtmlPath, 'utf8');
  for (const marker of ['Rendered before JavaScript arrives', 'Interactive island']) {
    if (!indexHtml.includes(marker)) {
      throw new Error(`Packed starter dist/index.html missing marker: ${marker}`);
    }
  }
  // Showcase delivery (#1530 + #1558): the authored tokens/recipes sheets
  // ride the build as content-addressed client assets, and the static page
  // declares them as marked external links — never a JS-embedded style blob
  // (that form retired with css``), never inline text (retired for every
  // URL-addressable sheet with the alpha15 S lane).
  const clientAssets = join(starter, 'dist', 'client', 'assets');
  const emittedSheets = existsSync(clientAssets)
    ? readdirSync(clientAssets).filter((name) => name.endsWith('.css'))
    : [];
  if (emittedSheets.length === 0) {
    throw new Error(
      'Packed starter build emitted no content-addressed client css asset ' +
        `(expected at least one under ${clientAssets})`,
    );
  }
  // Showcase delivery (#1530 + #1558; alpha15 S lane S-C1.2/S-C1.4): the
  // build emits the theme sheet and the component sheets as
  // content-addressed client assets, and the static page DECLARES them as
  // marked external stylesheet links — the zero-JS page is styled by those
  // links alone. The inline
  // `<style data-oe-static-styles>` fallback is retired for every
  // URL-addressable sheet (#1609), so this page's marker is a link and never
  // style text. Measured on the built appliance: six marked links, no
  // `<style>` tag.
  const declaredHrefs = findTagsNamed(indexHtml, 'link')
    .filter(
      (tag) =>
        attributeValue(tag, 'rel') === 'stylesheet' &&
        attributeValue(tag, 'data-oe-static-styles') !== undefined,
    )
    .map((tag) => attributeValue(tag, 'href'))
    .filter((href): href is string => href !== undefined);
  if (declaredHrefs.length === 0) {
    throw new Error(
      'Packed starter dist/index.html declares no marked external stylesheet link — ' +
        'the static page must be styled without JavaScript',
    );
  }
  for (const href of declaredHrefs) {
    if (!/^\/client\/assets\/[0-9a-f]{12}\.css$/.test(href)) {
      throw new Error(
        'Packed starter dist/index.html declares a stylesheet that is not a ' +
          `content-addressed client asset: ${href}`,
      );
    }
    if (!existsSync(join(starter, 'dist', href.slice(1)))) {
      throw new Error(`Packed starter declared stylesheet ${href} was not emitted`);
    }
  }
  if (/<style[^>]*data-oe-static-styles/.test(indexHtml)) {
    throw new Error(
      'Packed starter dist/index.html inlines a marked stylesheet for a URL-addressable ' +
        'sheet — the inline fallback retired with S-C1.2/S-C1.4',
    );
  }
  const aboutHtmlPath = join(starter, 'dist', 'about', 'index.html');
  if (!existsSync(aboutHtmlPath)) {
    throw new Error('Packed starter build did not prerender the zero-JS About page');
  }
  const aboutHtml = await readFile(aboutHtmlPath, 'utf8');
  if (!aboutHtml.includes('Static first, interactive where it counts')) {
    throw new Error('Packed starter dist/about/index.html missing the About heading');
  }
  if (!existsSync(join(starter, 'dist', 'openelement-mark.svg'))) {
    throw new Error('Packed starter build did not copy the public asset dist/openelement-mark.svg');
  }

  // Dependency-surface boundary: the generated SSR bundle must import only
  // the starter's package.json dependency surface. A surviving
  // @openelement/* bare specifier outside that surface would resolve only
  // through workspace aliases — the packed starter must never need them.
  const ssrBundlePath = join(starter, 'dist', 'server', 'entry.js');
  if (!existsSync(ssrBundlePath)) {
    throw new Error(`Packed starter build emitted no SSR bundle: ${ssrBundlePath}`);
  }
  const ssrBundle = await readFile(ssrBundlePath, 'utf8');
  const missingGeneratedImports = findMissingGeneratedImports(ssrBundle, generatedDependencies);
  const missingProductImports = missingGeneratedImports.filter((specifier) =>
    specifier.startsWith('@openelement/'),
  );
  if (missingProductImports.length > 0) {
    throw new Error(
      'Packed starter SSR bundle leaks non-product OpenElement imports. ' +
        'A consumer must not need internal package aliases.\n' +
        missingProductImports.map((specifier) => `- ${specifier}`).join('\n'),
    );
  }
  if (missingGeneratedImports.length > 0) {
    console.log(
      'Packed starter bundle references third-party runtime dependencies; their published ' +
        'dependency metadata is validated by the install legs.',
    );
  }
  console.log(`Packed starter SSG build passed for ${PACKAGE_VERSION}.`);
}
