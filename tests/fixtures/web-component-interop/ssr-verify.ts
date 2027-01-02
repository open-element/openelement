/**
 * The SSR fact of the interop qualification (ADR-0189 split of qualify.ts):
 * read the real clean-slate build's public root page, server entry, publish
 * manifest and per-route island manifest, and assert the SSG/DSD SSR contract
 * for the page and both generated hosts. Server-side only; the browser fact
 * lives in `browser-verify.ts`.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { escapeAttr, escapeHtml } from '@openelement/element/html';
import { findServerEntry } from '../../lib/qualify-harness/build-router.ts';
import { escapeRegExp } from '../../../tools/lib/text.ts';
import { requiredFrameworks } from './corpus-schema.ts';
import type {
  GeneratedHostSsrEvidence,
  GeneratedSsrHostSsrEvidence,
  InteropCorpus,
  InteropFramework,
  RouteIslandEntry,
  SsrComponentEvidence,
  SsrEvidence,
} from './corpus-schema.ts';

interface PublishFile {
  path: string;
  size: number;
  sha256: string;
  cacheControl: string;
}

/** The clean-slate build manifest (`dist/publish-manifest.json`). */
interface PublishManifest {
  version: number;
  complete: boolean;
  owner?: string;
  base?: string;
  files: PublishFile[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Read the ROOT page's generated HTML (`dist-public/index.html`).
 *
 * The qualification's SSR assertions describe the fixture route `/`. A tree
 * walk that returns the first `index.html` it meets is order-dependent, and on
 * case-insensitive macOS volumes `dist-public/about/index.html` sorts before
 * `dist-public/index.html`. The canonical public output path is therefore read
 * directly, and a missing root page is a hard failure: silently asserting
 * against another route's page would turn the SSR contract into a false pass
 * or an unexplainable mismatch, so this never guesses.
 */
async function readRootPageHtml(distPublic: string): Promise<string> {
  const rootPagePath = join(distPublic, 'index.html');
  try {
    return await readFile(rootPagePath, 'utf8');
  } catch {
    throw new Error(
      `SSG root page missing at ${rootPagePath} (canonical dist-public layout); refusing to ` +
        'fall back to another index.html because the SSR assertions must read the fixture route "/"',
    );
  }
}

/** Read and validate the build's published-file manifest, failing closed. */
async function readPublishManifest(distRoot: string): Promise<PublishManifest> {
  const manifestPath = join(distRoot, 'publish-manifest.json');
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    throw new Error(`clean-slate publish manifest missing or unreadable at ${manifestPath}`);
  }
  if (!isRecord(parsed)) throw new Error('publish manifest must be an object');
  if (parsed.version !== 3) throw new Error('publish manifest version must be 3');
  if (parsed.complete !== true) throw new Error('publish manifest must be complete');
  if (!Array.isArray(parsed.files)) throw new Error('publish manifest files must be an array');
  const files: PublishFile[] = [];
  for (const [index, entry] of parsed.files.entries()) {
    if (
      !isRecord(entry) ||
      typeof entry.path !== 'string' ||
      entry.path.length === 0 ||
      typeof entry.size !== 'number' ||
      !Number.isInteger(entry.size) ||
      entry.size < 0 ||
      typeof entry.sha256 !== 'string' ||
      typeof entry.cacheControl !== 'string'
    ) {
      throw new Error(`publish manifest files[${index}] is malformed`);
    }
    files.push({
      path: entry.path,
      size: entry.size,
      sha256: entry.sha256,
      cacheControl: entry.cacheControl,
    });
  }
  return {
    version: 3,
    complete: true,
    ...(typeof parsed.owner === 'string' ? { owner: parsed.owner } : {}),
    ...(typeof parsed.base === 'string' ? { base: parsed.base } : {}),
    files,
  };
}

/** Read the build's per-route island manifest entry for one route, failing closed. */
async function readRouteIslandManifest(
  distPublic: string,
  route: string,
): Promise<{ route: string; islands: RouteIslandEntry[] }> {
  const manifestDir = join(distPublic, 'island-manifests');
  let entries: string[];
  try {
    entries = await readdir(manifestDir);
  } catch {
    throw new Error(`route island manifest directory missing at ${manifestDir}`);
  }
  for (const file of entries.sort()) {
    if (!file.endsWith('.json')) continue;
    const parsed: unknown = JSON.parse(await readFile(join(manifestDir, file), 'utf8'));
    if (!isRecord(parsed) || parsed.route !== route) continue;
    if (!Array.isArray(parsed.islands)) {
      throw new Error(`${file}: route island manifest islands must be an array`);
    }
    const islands: RouteIslandEntry[] = [];
    for (const [index, entry] of parsed.islands.entries()) {
      if (
        !isRecord(entry) ||
        typeof entry.tagName !== 'string' ||
        typeof entry.chunkUrl !== 'string' ||
        typeof entry.strategy !== 'string'
      ) {
        throw new Error(`${file}: islands[${index}] must declare tagName, chunkUrl and strategy`);
      }
      islands.push({
        tagName: entry.tagName,
        chunkUrl: entry.chunkUrl,
        strategy: entry.strategy,
      });
    }
    return { route, islands };
  }
  throw new Error(
    `route island manifest for ${JSON.stringify(route)} not found under ${manifestDir}`,
  );
}

/** The comparison of a generated shadow host's marked links with the published list. */
interface GeneratedSsrStyleLinkAnalysis {
  readonly expected: readonly string[];
  readonly markedHrefs: readonly string[];
  readonly insideTemplate: boolean;
  readonly failures: readonly string[];
}

/**
 * Compare a generated shadow host's marked stylesheet links with the build's
 * delivered list for that tag.
 *
 * Clean-slate shadow components declare styles through side-effect ESM CSS
 * imports; the compiler resolves each import to an emitted
 * `/client/assets/oe-<tag>.css` asset and the SSR host serializer emits ONE
 * marked link per delivered sheet INSIDE the DSD template (a document link
 * cannot reach a shadow tree). Links must appear exactly once, in authored
 * order, and inside the template.
 *
 * Pure: the caller supplies the delivered list and the host region, so the
 * negative controls in the fixture test can falsify every half of the rule
 * without a build.
 */
export function analyzeGeneratedSsrStyleLinks(
  region: string,
  tag: string,
  expected: readonly string[],
): GeneratedSsrStyleLinkAnalysis {
  const failures: string[] = [];
  const templateOpen = region.search(/<template\b/i);
  const templateClose = templateOpen >= 0 ? region.indexOf('</template>', templateOpen) : -1;
  const marked: Array<{ href: string | null; at: number }> = [];
  for (const match of region.matchAll(/<link\b[^>]*data-oe-static-styles[^>]*>/gi)) {
    marked.push({
      href: /\shref="([^"]+)"/i.exec(match[0])?.[1] ?? null,
      at: match.index ?? -1,
    });
  }
  const insideTemplate =
    templateOpen >= 0 &&
    templateClose > templateOpen &&
    marked.every((entry) => entry.at > templateOpen && entry.at < templateClose);
  if (expected.length === 0) {
    failures.push(
      `${tag}: the build published no style-link row for this generated host (its authored ` +
        'ESM CSS import must be delivered as a marked DSD link)',
    );
  }
  if (marked.length !== expected.length) {
    failures.push(
      `${tag}: the DSD template must declare exactly one marked stylesheet link per delivered ` +
        `sheet (expected ${expected.length}, saw ${marked.length})`,
    );
  }
  for (const entry of marked) {
    if (!insideTemplate) {
      failures.push(
        `${tag}: marked stylesheet link ${JSON.stringify(entry.href)} is not inside the DSD template`,
      );
    }
    if (entry.href === null) {
      failures.push(`${tag}: a marked stylesheet link does not carry an href`);
    }
  }
  const hrefs = marked.map((entry) => entry.href).filter((href): href is string => href !== null);
  const duplicates = [...new Set(hrefs.filter((href, index) => hrefs.indexOf(href) !== index))];
  for (const duplicate of duplicates) {
    failures.push(`${tag}: duplicate marked stylesheet link ${JSON.stringify(duplicate)}`);
  }
  if (hrefs.length === marked.length) {
    if (hrefs.length === expected.length && expected.some((url, index) => hrefs[index] !== url)) {
      failures.push(
        `${tag}: the marked stylesheet links ${JSON.stringify(hrefs)} do not match the build's ` +
          `delivered list ${JSON.stringify(expected)} (authored CSS import order)`,
      );
    }
  }
  return { expected, markedHrefs: hrefs, insideTemplate, failures };
}

/** Read the emitted client CSS asset a stylesheet URL names, or report why not. */
async function readEmittedCss(
  distPublic: string,
  href: string,
  tag: string,
  failures: string[],
): Promise<string | null> {
  if (!href.includes('/client/assets/') || !href.endsWith('.css')) {
    failures.push(
      `${tag}: the stylesheet link ${JSON.stringify(href)} does not name an emitted client .css asset`,
    );
    return null;
  }
  try {
    const text = await readFile(join(distPublic, href.replace(/^\/+/, '')), 'utf8');
    if (text.trim() === '') {
      failures.push(`${tag}: the emitted stylesheet ${href} is empty`);
      return null;
    }
    return text;
  } catch {
    failures.push(`${tag}: the stylesheet link ${href} names no emitted client asset`);
    return null;
  }
}

/** Assert one public path is present and non-empty in the publish manifest. */
function assertPublishedFile(
  manifest: PublishManifest,
  publicPath: string,
  label: string,
  failures: string[],
): void {
  const normalized = publicPath.replace(/^\/+/, '');
  const file = manifest.files.find((entry) => entry.path === normalized);
  if (!file) {
    failures.push(
      `${label}: public asset ${JSON.stringify(publicPath)} is missing from publish-manifest.json`,
    );
  } else if (file.size <= 0) {
    failures.push(`${label}: public asset ${JSON.stringify(publicPath)} is empty`);
  }
}

/**
 * The intended clean-slate style delivery, proven from build facts and emitted
 * bytes: the shadow host's side-effect CSS import resolves to the published
 * `/client/assets/oe-<tag>.css` asset; the DSD template declares exactly one
 * marked link for it inside the template; and the emitted asset carries the
 * authored rule.
 */
async function assertGeneratedSsrStyleDelivery(
  distPublic: string,
  publishManifest: PublishManifest,
  corpus: InteropCorpus,
  region: string,
  failures: string[],
): Promise<GeneratedSsrStyleLinkAnalysis> {
  const host = corpus.generatedSsrHost;
  const authoredHref = `/client/assets/oe-${host.tag}.css`;
  const expected = [authoredHref];
  if (host.styleDelivery.authored !== expected.length) {
    failures.push(
      `${host.tag}: the clean-slate build delivers ${expected.length} authored stylesheet link(s); ` +
        `the corpus styleDelivery declares ${host.styleDelivery.authored}`,
    );
  }
  assertPublishedFile(publishManifest, authoredHref, host.tag, failures);
  const analysis = analyzeGeneratedSsrStyleLinks(region, host.tag, expected);
  failures.push(...analysis.failures);
  const css = await readEmittedCss(distPublic, authoredHref, host.tag, failures);
  if (css !== null && !css.includes(`.${host.styleClass}`)) {
    failures.push(
      `${host.tag}: the authored stylesheet ${authoredHref} does not carry the authored ` +
        `.${host.styleClass} rule`,
    );
  }
  return analysis;
}

export async function verifySsr(appDir: string, corpus: InteropCorpus): Promise<SsrEvidence> {
  const distPublic = join(appDir, 'dist-public');
  const distRoot = join(appDir, 'dist');
  const html = await readRootPageHtml(distPublic);
  const serverEntryPath = await findServerEntry(distRoot);
  const entryText = await readFile(serverEntryPath, 'utf8');
  const publishManifest = await readPublishManifest(distRoot);
  const routeManifest = await readRouteIslandManifest(distPublic, corpus.application.route);
  const failures: string[] = [];

  assertPublishedFile(publishManifest, '/index.html', 'index.html', failures);
  if (!entryText.includes('createOpenElementHandler')) {
    failures.push('server entry does not create the clean-slate openElement handler');
  }
  if (!entryText.includes('islandAssets')) {
    failures.push('server entry manifest does not carry islandAssets');
  }
  const islandByTag = new Map<string, RouteIslandEntry>();
  for (const entry of routeManifest.islands) {
    if (islandByTag.has(entry.tagName)) {
      failures.push(`${entry.tagName}: route island manifest declares the tag more than once`);
      continue;
    }
    islandByTag.set(entry.tagName, entry);
    if (!/^\/client\/(?:[\w-]+\/)*[\w.-]+\.js$/.test(entry.chunkUrl)) {
      failures.push(
        `${entry.tagName}: island chunk URL ${JSON.stringify(entry.chunkUrl)} is not a local client JS asset`,
      );
    }
    assertPublishedFile(publishManifest, entry.chunkUrl, entry.tagName, failures);
    if (!entryText.includes(entry.chunkUrl)) {
      failures.push(
        `${entry.tagName}: island chunk ${entry.chunkUrl} is not referenced by the server entry islandAssets manifest`,
      );
    }
  }

  // The canonical fixture island's region. The generated-host block authors the
  // same foreign tags and the same child texts, so the pre-existing
  // `html.includes` / root-tag checks stay green even if the canonical
  // placement regresses. Every pre-existing foreign-tag assertion therefore
  // reads ONLY this region; the generated-host block has its own scoped region
  // below.
  const fixtureTag = corpus.application.fixtureTag;
  const escapedFixture = escapeRegExp(fixtureTag);
  const fixtureTagPattern = new RegExp(`<${escapedFixture}(?:\\s[^>]*)?>`, 'i');
  const fixtureTagPresent = fixtureTagPattern.test(html);
  const fixtureOpen = html.search(fixtureTagPattern);
  const fixtureClose = html.lastIndexOf(`</${fixtureTag}>`);
  const fixtureRegion =
    fixtureOpen >= 0 && fixtureClose > fixtureOpen ? html.slice(fixtureOpen, fixtureClose) : '';
  if (fixtureRegion === '') {
    failures.push(`${fixtureTag}: canonical fixture region missing from SSR HTML`);
  }

  const foreignComponents: SsrComponentEvidence[] = [];
  for (const component of corpus.components) {
    const escapedTag = escapeRegExp(component.tag);
    const tagPresent = new RegExp(`<${escapedTag}(?:\\s[^>]*)?>`, 'i').test(fixtureRegion);
    const lightDomChildPresent = fixtureRegion.includes(component.slotText);
    const dsdTemplate = new RegExp(
      `<${escapedTag}(?:\\s[^>]*)?>\\s*<template\\s+shadowrootmode`,
      'i',
    ).test(fixtureRegion);
    const island = islandByTag.get(component.tag) ?? null;
    foreignComponents.push({
      tag: component.tag,
      tagPresent,
      lightDomChildPresent,
      dsdTemplate,
      island,
    });
    if (!tagPresent) {
      failures.push(`${component.tag}: tag missing from SSR HTML`);
    }
    if (!lightDomChildPresent) {
      failures.push(`${component.tag}: authored light-DOM child missing`);
    }
    if (dsdTemplate) {
      failures.push(`${component.tag}: unknown foreign tag received a DSD template`);
    }
    if (island) {
      failures.push(
        `${component.tag}: unknown foreign tag was published as an island entry (${island.chunkUrl})`,
      );
    }
  }

  const fixtureDsd = new RegExp(
    `<${escapedFixture}(?:\\s[^>]*)?>\\s*<template\\s+shadowrootmode`,
    'i',
  ).test(html);
  if (!fixtureTagPresent) {
    failures.push(`${fixtureTag}: OpenElement fixture missing from SSR HTML`);
  }
  if (!fixtureDsd) {
    failures.push(`${fixtureTag}: expected DSD fixture root missing`);
  }

  // The live generated host is a shadow-root live component in the clean-slate
  // compiler, so it DSD SSR by default and carries its authored light children
  // after the template.
  const generated = corpus.generatedHost;
  const escapedGenerated = escapeRegExp(generated.tag);
  const generatedTagPattern = new RegExp(`<${escapedGenerated}(?:\\s[^>]*)?>`, 'i');
  const generatedTagPresent = generatedTagPattern.test(html);
  const generatedDsdTemplate = new RegExp(
    `<${escapedGenerated}(?:\\s[^>]*)?>\\s*<template\\s+shadowrootmode`,
    'i',
  ).test(html);
  const generatedOpen = html.search(generatedTagPattern);
  const generatedClose = html.lastIndexOf(`</${generated.tag}>`);
  const generatedRegion =
    generatedOpen >= 0 && generatedClose > generatedOpen
      ? html.slice(generatedOpen, generatedClose)
      : '';
  const generatedOpenTag = new RegExp(`<${escapedGenerated}([^>]*)>`, 'i').exec(html);
  const generatedIdMatches =
    generatedOpenTag !== null &&
    new RegExp(`\\sid="${escapeRegExp(generated.id)}"`, 'i').test(generatedOpenTag[1] ?? '');
  const escapedCaption = escapeRegExp(generated.lightCaptionId);
  const escapedSlotName = escapeRegExp(generated.captionSlotName);
  const lightCaptionPresent =
    new RegExp(`<span[^>]*\\sid="${escapedCaption}"[^>]*\\sslot="${escapedSlotName}"`, 'i').test(
      generatedRegion,
    ) ||
    new RegExp(`<span[^>]*\\sslot="${escapedSlotName}"[^>]*\\sid="${escapedCaption}"`, 'i').test(
      generatedRegion,
    );
  const lightChildrenPresent = Object.fromEntries(
    corpus.components.map((component) => {
      const id = escapeRegExp(generated.ids[component.framework]);
      const tag = escapeRegExp(component.tag);
      return [
        component.framework,
        new RegExp(`<${tag}[^>]*\\sid="${id}"`, 'i').test(generatedRegion),
      ];
    }),
  ) as Record<InteropFramework, boolean>;
  const generatedIsland = islandByTag.get(generated.tag) ?? null;
  const generatedHostEvidence: GeneratedHostSsrEvidence = {
    tag: generated.tag,
    id: generated.id,
    idMatches: generatedIdMatches,
    tagPresent: generatedTagPresent,
    lightCaptionPresent,
    lightChildrenPresent,
    dsdTemplate: generatedDsdTemplate,
    island: generatedIsland,
  };

  if (!generatedTagPresent) {
    failures.push(`${generated.tag}: generated host tag missing from SSR HTML`);
  }
  if (!generatedIdMatches) {
    failures.push(
      `${generated.tag}: generated host id is not ${JSON.stringify(generated.id)} in SSR HTML`,
    );
  }
  if (generatedOpen < 0 || generatedClose <= generatedOpen) {
    failures.push(`${generated.tag}: generated host region missing from SSR HTML`);
  }
  if (!generatedDsdTemplate) {
    failures.push(`${generated.tag}: generated host has no DSD template in SSR HTML`);
  }
  if (!lightCaptionPresent) {
    failures.push(`${generated.lightCaptionId}: authored named-slot light child missing`);
  }
  for (const framework of requiredFrameworks) {
    if (!lightChildrenPresent[framework]) {
      failures.push(
        `${generated.ids[framework]}: ${framework} probe missing from the generated host's light DOM`,
      );
    }
  }
  if (!generatedIsland) {
    failures.push(`${generated.tag}: live generated host has no route island manifest entry`);
  } else if (generatedIsland.strategy !== 'load') {
    failures.push(
      `${generated.tag}: island strategy=${JSON.stringify(generatedIsland.strategy)}, expected "load"`,
    );
  }

  // The REAL build must serve the page's live generated shadow host through the
  // compiler DSD SSR host, the route island manifest entry and the emitted
  // shadow stylesheet asset. Structural facts only (the byte-level escaping is
  // pinned by the Node compiler tests); the host must be server-rendered with
  // literal attributes and the light child after `</template>`.
  const generatedSsr = corpus.generatedSsrHost;
  const generatedSsrOpenTagPattern = new RegExp(`<${escapeRegExp(generatedSsr.tag)}([^>]*)>`, 'i');
  const generatedSsrOpenTag = generatedSsrOpenTagPattern.exec(html);
  const generatedSsrOpen = generatedSsrOpenTag?.index ?? -1;
  const generatedSsrClose = html.indexOf(`</${generatedSsr.tag}>`, generatedSsrOpen);
  const generatedSsrRegion =
    generatedSsrOpen >= 0 && generatedSsrClose > generatedSsrOpen
      ? html.slice(generatedSsrOpen, generatedSsrClose + generatedSsr.tag.length + 3)
      : '';
  const generatedSsrTagPresent = generatedSsrOpen >= 0;
  const generatedSsrOpenAttrs = generatedSsrOpenTag?.[1] ?? '';
  const generatedSsrIdMatches =
    generatedSsrOpenTag !== null &&
    new RegExp(`\\sid="${escapeRegExp(generatedSsr.id)}"`, 'i').test(generatedSsrOpenAttrs);
  const generatedSsrDsdTemplate = /<template\s+shadowrootmode="open"/i.test(generatedSsrRegion);
  const generatedSsrTemplateClose = generatedSsrRegion.indexOf('</template>');
  const generatedSsrLightChild = generatedSsrRegion.indexOf(
    `<span slot="${generatedSsr.lightChildSlot}">`,
  );
  const generatedSsrLightChildAfterTemplate =
    generatedSsrTemplateClose >= 0 && generatedSsrLightChild > generatedSsrTemplateClose;
  const generatedSsrRawScriptAbsent = !generatedSsrRegion.includes('<script');
  const generatedSsrEscapedTitleAttr = ` title="${escapeAttr(generatedSsr.title)}"`;
  const generatedSsrEscapedNoteAttr = ` note="${escapeAttr(generatedSsr.note)}"`;
  const generatedSsrEscapedTitleText = escapeHtml(generatedSsr.title);
  const generatedSsrEscapedNoteText = escapeHtml(generatedSsr.note);
  const generatedSsrTitleAttrPresent = generatedSsrOpenAttrs.includes(generatedSsrEscapedTitleAttr);
  const generatedSsrNoteAttrPresent = generatedSsrOpenAttrs.includes(generatedSsrEscapedNoteAttr);
  const generatedSsrTitleTextPresent = generatedSsrRegion.includes(generatedSsrEscapedTitleText);
  const generatedSsrNoteTextPresent = generatedSsrRegion.includes(generatedSsrEscapedNoteText);
  const styleLinkAnalysis = await assertGeneratedSsrStyleDelivery(
    distPublic,
    publishManifest,
    corpus,
    generatedSsrRegion,
    failures,
  );
  const generatedSsrIsland = islandByTag.get(generatedSsr.tag) ?? null;
  const generatedSsrHostEvidence: GeneratedSsrHostSsrEvidence = {
    tag: generatedSsr.tag,
    id: generatedSsr.id,
    idMatches: generatedSsrIdMatches,
    tagPresent: generatedSsrTagPresent,
    dsdTemplate: generatedSsrDsdTemplate,
    lightChildAfterTemplate: generatedSsrLightChildAfterTemplate,
    rawScriptAbsent: generatedSsrRawScriptAbsent,
    styleLinks: {
      count: styleLinkAnalysis.markedHrefs.length,
      hrefs: styleLinkAnalysis.markedHrefs,
      insideTemplate: styleLinkAnalysis.insideTemplate,
      expected: styleLinkAnalysis.expected,
      authored: generatedSsr.styleDelivery.authored,
    },
    island: generatedSsrIsland,
  };
  if (!generatedSsrTagPresent) {
    failures.push(`${generatedSsr.tag}: generated shadow host tag missing from SSR HTML`);
  }
  if (!generatedSsrIdMatches) {
    failures.push(
      `${generatedSsr.tag}: generated host id is not ${JSON.stringify(generatedSsr.id)} in SSR HTML`,
    );
  }
  if (!generatedSsrDsdTemplate) {
    failures.push(
      `${generatedSsr.tag}: generated shadow host has no canonical DSD template in the real build`,
    );
  }
  if (!generatedSsrLightChildAfterTemplate) {
    failures.push(
      `${generatedSsr.tag}: the page light child is not after </template> (slot distribution)`,
    );
  }
  if (!generatedSsrRawScriptAbsent) {
    failures.push(`${generatedSsr.tag}: raw script markup reached the generated host content`);
  }
  if (!generatedSsrTitleAttrPresent) {
    failures.push(
      `${generatedSsr.tag}: literal title attribute is not safely escaped on the host element`,
    );
  }
  if (!generatedSsrNoteAttrPresent) {
    failures.push(
      `${generatedSsr.tag}: literal note attribute is not safely escaped on the host element`,
    );
  }
  if (!generatedSsrTitleTextPresent || !generatedSsrNoteTextPresent) {
    failures.push(
      `${generatedSsr.tag}: literal prop values are not safely escaped in the shadow content`,
    );
  }
  if (!generatedSsrIsland) {
    failures.push(`${generatedSsr.tag}: live shadow host has no route island manifest entry`);
  } else if (generatedSsrIsland.strategy !== 'load') {
    failures.push(
      `${generatedSsr.tag}: island strategy=${JSON.stringify(generatedSsrIsland.strategy)}, expected "load"`,
    );
  }

  if (failures.length > 0) {
    throw new Error(`SSR interoperability mismatches:\n- ${failures.join('\n- ')}`);
  }
  return {
    htmlPath: 'dist-public/index.html',
    serverEntryPath: 'dist/server/entry.js',
    publishManifestPath: 'dist/publish-manifest.json',
    routeIslands: routeManifest.islands,
    fixture: {
      tag: fixtureTag,
      tagPresent: fixtureTagPresent,
      dsdTemplate: fixtureDsd,
    },
    foreignComponents,
    generatedHost: generatedHostEvidence,
    generatedSsrHost: generatedSsrHostEvidence,
  };
}
