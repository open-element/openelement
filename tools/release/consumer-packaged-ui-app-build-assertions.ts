/**
 * consumer-packaged-ui-app-build-assertions.ts — the SSG build-artifact proof
 * of the packed-artifact UI-appliance consumer walkthrough
 * (tools/release/consumer-packaged-ui-app.ts).
 *
 * After the appliance's real SSG build it proves the client/server artifact
 * shape: activation-provider attribution, prerendered hosts and markers, the
 * installed package sheet travelling the content-addressed asset protocol, the
 * dependency-only utility candidates in the component sheet, scope routing for
 * a light root, the widget's marked DSD sheet link, per-component island
 * chunks, and the zero-inline scan (component CSS text must never ride JS).
 */

import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BROWSER_ENTRY_GRAPH_ARTIFACT_FILE } from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';
import { readBrowserEntryGraph } from '../repo/browser-entry-graph-reader.ts';
import { attributeValue, findTags, findTagsNamed } from '../lib/built-html.ts';
import {
  ABSENT_UTILITY_PROBES,
  LIGHT_ROOT_UTILITY,
  PROBE_ROLE,
  STARTER_ISLAND_UTILITY,
  UI_SHEET_MARKERS,
  UTILITY_WIDGET_CANDIDATES,
  UTILITY_WIDGET_TAG,
} from './consumer-packaged-ui-app-sources.ts';

/**
 * The rule selectors of a component sheet, normalized for comparison against
 * the build-processed copy: comments dropped, whitespace collapsed, whitespace
 * around a selector-list comma removed, attribute quotes removed (a CSS
 * minifier writes `:host(:not([size])) .btn,:host([size=md]) .btn` for the
 * authored `… .btn, … .btn` and normalizes `[size='sm']` to `[size=sm]`).
 * The minifier preserves selector text — it rewrites declarations — so the
 * selector set is what survives as the sheet's provenance.
 */
function sheetSelectors(css: string): string[] {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('{')
    .slice(0, -1)
    .map((part) => (part.split('}').pop() ?? '').replace(/\s+/g, ' ').trim())
    .filter((selector) => selector !== '' && !selector.startsWith('@'))
    .map((selector) =>
      selector
        .replace(/\s*,\s*/g, ',')
        .replace(/\[([^\]]*)\]/g, (_, body: string) => `[${body.replace(/['"]/g, '')}]`),
    );
}

/** See the file header; runs after the appliance's real SSG build succeeds. */
export async function assertUiLabBuildArtifacts(
  starter: string,
  uiSheet: string,
  uiSheetPath: string,
): Promise<void> {
  const { artifact: graph, evaluation } = await readBrowserEntryGraph(
    join(starter, 'dist', 'client', BROWSER_ENTRY_GRAPH_ARTIFACT_FILE),
  );
  if (graph === null) {
    throw new Error(
      `Packed UI appliance browser graph is UNPROVEN (${evaluation.reason}): ${evaluation.detail}`,
    );
  }
  // The packed entry retains its public authoring exports, but direct
  // activation uses the constructor in its compiled provider. A bundler
  // may retain or remove the intermediate re-exporting façade.
  for (const tag of ['open-button', 'open-code-block']) {
    const island = graph.islands.find((row) => row.tag === tag);
    if (
      island?.moduleId !== `node_modules/@openelement/ui/src/${tag}.generated.js` ||
      island.chunkFile !== island.activationChunkFile
    ) {
      throw new Error(
        `Packed UI appliance did not attribute ${tag} to its compiled activation provider`,
      );
    }
  }

  const serverEntry = join(starter, 'dist', 'server', 'index.js');
  if (!existsSync(serverEntry)) {
    throw new Error(
      `Packed UI appliance build emitted no request-time server entry: ${serverEntry}`,
    );
  }

  // The prerendered appliance page carries the three hosts and the package
  // sheets as DSD text (the SSR half of the style protocol).
  const uiLabHtml = join(starter, 'dist', 'ui-lab', 'index.html');
  if (!existsSync(uiLabHtml)) {
    throw new Error('Packed UI appliance build did not prerender the /ui-lab page');
  }
  const uiLabBody = await readFile(uiLabHtml, 'utf8');
  for (const marker of [
    '<open-button',
    '<open-dialog',
    '<open-code-block',
    'data-oe-static-styles',
    '/client/assets/',
  ]) {
    if (!uiLabBody.includes(marker)) {
      throw new Error(`Packed UI appliance dist/ui-lab/index.html missing marker: ${marker}`);
    }
  }

  // The sheets left the JS: each installed sheet's exact bytes exist as a
  // content-addressed client asset (the client half of the protocol).
  const clientAssetsDir = join(starter, 'dist', 'client', 'assets');
  const emittedSheets = existsSync(clientAssetsDir)
    ? (await readdir(clientAssetsDir)).filter((name) => name.endsWith('.css'))
    : [];
  if (emittedSheets.length === 0) {
    throw new Error(
      `Packed UI appliance build emitted no client css assets under ${clientAssetsDir}`,
    );
  }
  // Identity is asserted by PROVENANCE, not by byte-equality: Vite's CSS
  // pipeline is the ONE processing path for a sheet's text (ADR-0164,
  // S-C1.3 follow-up), and a production build runs its CSS minifier over the
  // emitted asset, so the asset is the PROCESSED sheet (`blue` becomes
  // `#00f`, comments and whitespace are gone) and can never equal the
  // authored file. An emitted asset must instead carry every rule SELECTOR
  // the installed sheet declares — an inlined copy or a framework-generated
  // sheet cannot — and a shadow component's sheet must ship unscoped.
  const installedSelectors = sheetSelectors(uiSheet);
  const emittedTexts = await Promise.all(
    emittedSheets.map(async (name) => ({
      name,
      css: await readFile(join(clientAssetsDir, name), 'utf8'),
    })),
  );
  const provenance = emittedTexts.filter(({ css }) => {
    const selectors = sheetSelectors(css);
    return installedSelectors.every((selector) => selectors.includes(selector));
  });
  if (provenance.length === 0) {
    throw new Error(
      'Packed UI appliance build emitted no client css asset carrying the installed ' +
        `@openelement/ui open-button sheet's rules (${uiSheetPath}) — the package sheet ` +
        'did not travel the style asset protocol',
    );
  }
  for (const { name, css } of provenance) {
    if (css.includes('@scope (')) {
      throw new Error(
        `Packed UI appliance sheet asset ${name} is @scope-wrapped — a shadow-root ` +
          "component's sheet ships unscoped",
      );
    }
  }
  // The dependency-only utility probe (S-C2/S-13): the component stylesheet
  // must carry the widget's unnoticed utility classes — they exist only in
  // the installed package's compiled candidates — and nothing else.
  const componentSheet = emittedTexts.find(({ css }) => css.includes('.p-8'));
  if (componentSheet === undefined) {
    throw new Error(
      'Packed UI appliance emitted no component stylesheet carrying the dependency-only ' +
        `utility candidates (${UTILITY_WIDGET_CANDIDATES.join(', ')}) — the packaged candidate ` +
        "facts did not reach the consumer build's Tailwind compile",
    );
  }
  for (const candidate of UTILITY_WIDGET_CANDIDATES) {
    if (!componentSheet.css.includes(`.${candidate}`)) {
      throw new Error(
        `Component stylesheet ${componentSheet.name} is missing the unseen utility .${candidate} ` +
          `(dependency-only candidate):\n${componentSheet.css.slice(0, 400)}`,
      );
    }
  }
  // Gap A: the STARTER's own island utility must be compiled into the same
  // component sheet — a generated-starter shadow island using Tailwind
  // utilities with no hidden style plumbing.
  if (!componentSheet.css.includes(`.${STARTER_ISLAND_UTILITY}`)) {
    throw new Error(
      `Component stylesheet ${componentSheet.name} is missing the starter island's ` +
        `utility .${STARTER_ISLAND_UTILITY} (generated app source)`,
    );
  }
  // No full utility bundle: rules for utilities nothing references cannot be
  // in a per-candidate compile.
  // ADR-0167: the package's DECLARED theme source compiled into the sheet —
  // the role declaration and the `bg-probe` rule that reads it. No
  // application source names this sheet; only the probe package does.
  if (!componentSheet.css.includes(`${PROBE_ROLE}:`)) {
    throw new Error(
      `Component stylesheet ${componentSheet.name} is missing the declared package role ` +
        `${PROBE_ROLE} — the declaration's source did not compile:\n${componentSheet.css.slice(0, 400)}`,
    );
  }
  if (!componentSheet.css.includes('bg-probe') || !componentSheet.css.includes(PROBE_ROLE)) {
    throw new Error(
      `Component stylesheet ${componentSheet.name} carries no bg-probe rule over ${PROBE_ROLE}:\n` +
        componentSheet.css.slice(0, 400),
    );
  }
  for (const absent of ABSENT_UTILITY_PROBES) {
    if (componentSheet.css.includes(`.${absent}`)) {
      throw new Error(
        `Component stylesheet ${componentSheet.name} carries .${absent}, which no source ` +
          'references — the component sheet is compiling more than the admitted candidates',
      );
    }
  }
  // Scope routing: a light root's class is covered by the document entry AND
  // carried by the component sheet. Both halves are required, for different
  // reasons: the document sheet styles the light DOM the page renders into
  // when it is the document's own tree, and the component sheet is the only
  // resource that reaches a light root rendered INSIDE a shadow tree — which
  // the layout convention does for every page. A sheet that carries the class
  // in one place only would leave one of those two placements unstyled.
  const documentSheets = emittedTexts.filter(({ css }) => css.includes(`.${LIGHT_ROOT_UTILITY}`));
  if (documentSheets.length === 0) {
    throw new Error(
      `No emitted stylesheet carries the light root's utility .${LIGHT_ROOT_UTILITY} — the ` +
        'document entry must compile the page-level classes',
    );
  }
  if (!componentSheet.css.includes(`.${LIGHT_ROOT_UTILITY}`)) {
    throw new Error(
      `Component stylesheet ${componentSheet.name} does not carry the light root's ` +
        `.${LIGHT_ROOT_UTILITY} — a page rendered inside the layout's shadow template has no ` +
        'other resource to reach it',
    );
  }
  // The widget's DSD template declares that component sheet as a marked link:
  // a shadow tree is styled by its own resource, never by a document node.
  // The widget's DSD template declares that component sheet as a marked link.
  // Read through the ONE built-HTML parser (audit S5-03): the marked link must
  // sit after the widget's start tag, whatever attribute spelling/order the
  // serializer emits.
  const widgetTag = findTags(uiLabBody).find((tag) => tag.name === UTILITY_WIDGET_TAG);
  const widgetSheetLink =
    widgetTag === undefined
      ? undefined
      : findTagsNamed(uiLabBody, 'link').find(
          (tag) =>
            tag.start > widgetTag.end &&
            attributeValue(tag, 'rel') === 'stylesheet' &&
            attributeValue(tag, 'data-oe-static-styles') !== undefined,
        );
  const widgetSheetHref =
    widgetSheetLink === undefined ? undefined : attributeValue(widgetSheetLink, 'href');
  if (widgetSheetHref === undefined) {
    throw new Error(
      `<${UTILITY_WIDGET_TAG}> carries no marked stylesheet link in its DSD template — the ` +
        'shadow component was not styled by its own component sheet',
    );
  }
  if (!widgetSheetHref.includes(componentSheet.name)) {
    throw new Error(
      `<${UTILITY_WIDGET_TAG}> declares ${widgetSheetHref} as its sheet, but the component ` +
        `stylesheet is ${componentSheet.name}`,
    );
  }

  // Package island attribution: the client build's identity join produced a
  // chunk per exercised component (fail-closed in the build; asserted here
  // as the consumer form).
  const islandsDir = join(starter, 'dist', 'client', 'islands');
  const islandFiles = existsSync(islandsDir) ? await readdir(islandsDir) : [];
  for (const tag of ['open-button', 'open-dialog', 'open-code-block']) {
    if (!islandFiles.some((name) => name.startsWith(`island-${tag}`))) {
      throw new Error(
        `Packed UI appliance client build emitted no island-${tag} chunk ` +
          `(islands: ${islandFiles.join(', ')})`,
      );
    }
  }

  // Zero-inline scan: no emitted client JS may carry component CSS text — a
  // silent inline would deliver the styles as JS bytes instead of assets.
  for (const file of islandFiles.filter((name) => name.endsWith('.js'))) {
    const source = await readFile(join(islandsDir, file), 'utf8');
    for (const marker of UI_SHEET_MARKERS) {
      if (source.includes(marker)) {
        throw new Error(
          `Packed UI appliance island chunk ${file} carries component CSS text ` +
            `("${marker}") — the sheets must ship as emitted .css assets, not JS bytes`,
        );
      }
    }
  }
}
