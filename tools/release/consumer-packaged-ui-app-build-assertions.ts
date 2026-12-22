/** Verify the packed UI build's activation graph, prerendered hosts and CSS delivery. */

import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BROWSER_ENTRY_GRAPH_ARTIFACT_FILE } from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';
import { readBrowserEntryGraph } from '../lib/browser-entry-graph-reader.ts';
import { attributeValue, findElements, findTags, findTagsNamed } from '../lib/built-html.ts';
import {
  ABSENT_UTILITY_PROBES,
  PROBE_ROLE,
  STARTER_ABOUT_UTILITY,
  STARTER_ISLAND_UTILITY,
  UI_LAB_UTILITY,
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

// Exact matches exclude variants and prefixes such as hover:underline and underline-offset-4.
function utilitySelectors(css: string): Set<string> {
  return new Set(sheetSelectors(css).flatMap((list) => list.split(',')));
}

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

  const clientAssetsDir = join(starter, 'dist', 'client', 'assets');
  const emittedSheets = existsSync(clientAssetsDir)
    ? (await readdir(clientAssetsDir)).filter((name) => name.endsWith('.css'))
    : [];
  if (emittedSheets.length === 0) {
    throw new Error(
      `Packed UI appliance build emitted no client css assets under ${clientAssetsDir}`,
    );
  }
  // Minification changes declaration text. Compare the installed sheet's selectors.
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
  // The dependency-only widget and the retained starter routes share this sheet.
  const componentSheet = emittedTexts.find(({ css }) => css.includes('.p-8'));
  if (componentSheet === undefined) {
    throw new Error(
      'Packed UI appliance emitted no component stylesheet carrying the dependency-only ' +
        `utility candidates (${UTILITY_WIDGET_CANDIDATES.join(', ')}) — the packaged candidate ` +
        "facts did not reach the consumer build's Tailwind compile",
    );
  }
  const selectors = utilitySelectors(componentSheet.css);
  for (const candidate of [
    ...UTILITY_WIDGET_CANDIDATES,
    UI_LAB_UTILITY,
    STARTER_ISLAND_UTILITY,
    STARTER_ABOUT_UTILITY,
  ]) {
    if (!selectors.has(`.${candidate}`)) {
      throw new Error(
        `Component stylesheet ${componentSheet.name} is missing .${candidate}:\n` +
          componentSheet.css.slice(0, 400),
      );
    }
  }
  // Only the packed widget supplies this theme role (ADR-0167).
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
    if (selectors.has(`.${absent}`)) {
      throw new Error(
        `Component stylesheet ${componentSheet.name} carries .${absent}, which no source ` +
          'references — the component sheet is compiling more than the admitted candidates',
      );
    }
  }
  // About uses the default light layout. Only a stylesheet linked from its
  // own head can prove that the document receives the link decoration.
  const about = await readFile(join(starter, 'dist', 'about', 'index.html'), 'utf8');
  const head = findElements(about, 'head')[0]?.content ?? '';
  const hrefs = findTagsNamed(head, 'link')
    .filter((tag) => attributeValue(tag, 'rel') === 'stylesheet')
    .map((tag) => attributeValue(tag, 'href'));
  const styled = emittedTexts.some(
    (sheet) =>
      sheet !== componentSheet &&
      hrefs.includes(`/client/assets/${sheet.name}`) &&
      utilitySelectors(sheet.css).has(`.${STARTER_ABOUT_UTILITY}`),
  );
  if (!styled) {
    throw new Error(`About must link a document stylesheet with .${STARTER_ABOUT_UTILITY}`);
  }
  // The widget's server-rendered shadow template must link the component sheet.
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
    const chunk = graph.islands.find((row) => row.tag === tag)?.chunkFile;
    if (!chunk || !islandFiles.some((name) => 'islands/' + name === chunk)) {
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
