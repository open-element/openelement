/**
 * The SSR fact of the interop qualification (ADR-0189 split of qualify.ts):
 * read the real build's root page and server entry, extract the build's own
 * admission plan, and assert the SSG/DSD SSR contract for the class page and
 * both generated hosts. Server-side only; the browser fact lives in
 * `browser-verify.ts`.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { extractSsrAdmissionPlan } from '../../lib/qualify-harness/admission-plan.ts';
import { findServerEntry } from '../../lib/qualify-harness/build-router.ts';
import {
  extractRequestTimeStyleLinks,
  type RequestTimeStyleLinks,
} from '../../lib/qualify-harness/style-links.ts';
import { escapeRegExp } from '../../../tools/lib/text.ts';
import { GENERATED_HOST_CLIENT_ONLY_REASON, requiredFrameworks } from './corpus-schema.ts';
import type {
  GeneratedHostSsrEvidence,
  InteropFramework,
  GeneratedSsrHostSsrEvidence,
  InteropCorpus,
  SsrComponentEvidence,
  SsrEvidence,
} from './corpus-schema.ts';

/**
 * Read the ROOT page's generated HTML (`dist/index.html`).
 *
 * The qualification's SSR assertions describe the fixture route `/`. A tree
 * walk that returns the first `index.html` it meets is order-dependent, and on
 * case-insensitive macOS volumes `dist/about/index.html` sorts before
 * `dist/index.html`. The canonical build output path is therefore read
 * directly, and a missing root page is a hard failure: silently asserting
 * against another route's page would turn the SSR contract into a false pass
 * or an unexplainable mismatch, so this never guesses.
 */
async function readRootPageHtml(distDir: string): Promise<string> {
  const rootPagePath = join(distDir, 'index.html');
  try {
    return await readFile(rootPagePath, 'utf8');
  } catch {
    throw new Error(
      `SSG root page missing at ${rootPagePath} (canonical dist layout); refusing to ` +
        'fall back to another index.html because the SSR assertions must read the fixture route "/"',
    );
  }
}

/** The comparison of a generated shadow host's marked links with the seeded list. */
interface GeneratedSsrStyleLinkAnalysis {
  readonly expected: readonly string[];
  readonly markedHrefs: readonly string[];
  readonly insideTemplate: boolean;
  readonly failures: readonly string[];
}

/**
 * Compare a generated shadow host's marked stylesheet links with the build's
 * seeded delivery list for that tag.
 *
 * Intended after the class-lane deletion (#1805) P-1b delivery: a generated
 * shadow host's DSD template declares ONE marked link per delivered sheet — the
 * island's authored `styles` sheet(s) first, then the app-wide shared COMPONENT
 * stylesheet when the island's statically admitted class candidates reached it
 * (a generated host has no class-lane `static styles`/`__utilityClasses` pair,
 * so the class-candidate registry is the build-time authority and the shared
 * sheet styles the shadow tree through the same content-addressed asset). Both
 * links must be INSIDE the template (a document link cannot reach a shadow
 * tree), name emitted client assets, and appear exactly once, in seeded order.
 *
 * Pure: the caller supplies the seeded list and the host region, so the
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
      `${tag}: the build seeded no style-link row for this generated host (its authored ` +
        'sheet(s) and, when the shadow tree consumes it, the shared component sheet must be delivered)',
    );
  }
  if (marked.length !== expected.length) {
    failures.push(
      `${tag}: the DSD template must declare exactly one marked stylesheet link per delivered ` +
        `sheet (expected ${expected.length}: authored + shared component sheet), saw ${marked.length}`,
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
          `seeded delivery list ${JSON.stringify(expected)} (authored first, shared component sheet appended)`,
      );
    }
  }
  return { expected, markedHrefs: hrefs, insideTemplate, failures };
}

/** Read the emitted client asset a seeded stylesheet URL names, or report why not. */
async function readEmittedCss(
  distDir: string,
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
    const text = await readFile(join(distDir, href.replace(/^\/+/, '')), 'utf8');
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

/**
 * The intended two-link delivery, proven from build facts and emitted bytes:
 * the seeded list has exactly the authored sheets followed by the app-wide
 * shared component sheet; the DSD template declares exactly that list inside
 * the template; the authored asset carries the authored rule; the shared asset
 * is the shadow-applicable component sheet (`:host`), which is why the DSD —
 * and not a document link — has to declare it.
 *
 * The fixture's authored truth is `styleDelivery` in `corpus.json`: the
 * authored sheet count is the island's declared `styles` list; the shared
 * component sheet count is what P-1b appends for a generated shadow host whose
 * module contributed static class candidates. A regression on either side
 * (missing/extra link, outside the template, duplicate, wrong asset, stale
 * fixture fact) is a failure, never a skip.
 */
async function assertGeneratedSsrStyleDelivery(
  distDir: string,
  corpus: InteropCorpus,
  seed: RequestTimeStyleLinks,
  region: string,
  failures: string[],
): Promise<GeneratedSsrStyleLinkAnalysis> {
  const host = corpus.generatedSsrHost;
  const expected = seed.byTag.get(host.tag) ?? [];
  const analysis = analyzeGeneratedSsrStyleLinks(region, host.tag, expected);
  failures.push(...analysis.failures);
  const delivery = host.styleDelivery;
  const authored = expected.slice(0, delivery.authored);
  const shared = expected.slice(delivery.authored);
  if (expected.length !== delivery.authored + delivery.sharedComponentSheets) {
    failures.push(
      `${host.tag}: the build seeded ${expected.length} stylesheet link(s); the authored contract ` +
        `is ${delivery.authored} authored + ${delivery.sharedComponentSheets} shared component sheet(s)`,
    );
  }
  if (delivery.sharedComponentSheets > 0) {
    if (seed.componentSheets.length !== delivery.sharedComponentSheets) {
      failures.push(
        `${host.tag}: the build seeded ${seed.componentSheets.length} app-wide shared component ` +
          `sheet(s), the authored contract declares ${delivery.sharedComponentSheets}`,
      );
    }
    if (shared.some((href, index) => href !== seed.componentSheets[index])) {
      failures.push(
        `${host.tag}: the shared component sheet must be appended after the authored sheet(s) ` +
          `(seeded ${JSON.stringify(expected)}, component sheets ${JSON.stringify(seed.componentSheets)})`,
      );
    }
  }
  for (const href of authored) {
    const css = await readEmittedCss(distDir, href, host.tag, failures);
    if (css !== null && !css.includes(`.${host.styleClass}`)) {
      failures.push(
        `${host.tag}: the authored stylesheet ${href} does not carry the authored ` +
          `.${host.styleClass} rule`,
      );
    }
  }
  for (const href of shared) {
    const css = await readEmittedCss(distDir, href, host.tag, failures);
    if (css !== null && !css.includes(':host')) {
      failures.push(
        `${host.tag}: the shared component stylesheet ${href} carries no :host rule; the DSD ` +
          'declares it so the shadow tree can be styled, so it is not the shared component sheet',
      );
    }
  }
  return analysis;
}

export async function verifySsr(appDir: string, corpus: InteropCorpus): Promise<SsrEvidence> {
  const distDir = join(appDir, 'dist');
  const html = await readRootPageHtml(distDir);
  const entryPath = await findServerEntry(distDir);
  const entryText = await readFile(entryPath, 'utf8');
  const plan = extractSsrAdmissionPlan(entryText);
  const styleLinkSeed = extractRequestTimeStyleLinks(entryText);
  const decisions = new Map(plan.decisions.map((decision) => [decision.tagName, decision]));
  const foreignComponents: SsrComponentEvidence[] = [];
  const failures: string[] = [];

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

  for (const component of corpus.components) {
    const escapedTag = escapeRegExp(component.tag);
    const tagPresent = new RegExp(`<${escapedTag}(?:\\s[^>]*)?>`, 'i').test(fixtureRegion);
    const lightDomChildPresent = fixtureRegion.includes(component.slotText);
    const dsdTemplate = new RegExp(
      `<${escapedTag}(?:\\s[^>]*)?>\\s*<template\\s+shadowrootmode`,
      'i',
    ).test(fixtureRegion);
    const decision = decisions.get(component.tag) ?? null;
    foreignComponents.push({
      tag: component.tag,
      tagPresent,
      lightDomChildPresent,
      dsdTemplate,
      admission: decision ? { renderPath: decision.renderPath, reason: decision.reason } : null,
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
    if (!decision) {
      failures.push(`${component.tag}: no admission decision was emitted`);
    } else if (decision.renderPath !== 'client-only') {
      failures.push(`${component.tag}: admission=${decision.renderPath}, expected client-only`);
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

  // M09-3 generated-host block. The generated island declares `ssr: false`
  // (M11 wiring owns entry-level DSD SSR), so its only honest server form is a
  // plain host tag carrying the authored light children; the admission plan
  // must say client-only and must not list the tag as renderable.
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
  const generatedDecision = decisions.get(generated.tag) ?? null;
  const generatedHostEvidence: GeneratedHostSsrEvidence = {
    tag: generated.tag,
    id: generated.id,
    idMatches: generatedIdMatches,
    tagPresent: generatedTagPresent,
    lightCaptionPresent,
    lightChildrenPresent,
    dsdTemplate: generatedDsdTemplate,
    admission: generatedDecision
      ? { renderPath: generatedDecision.renderPath, reason: generatedDecision.reason }
      : null,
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
    failures.push(`${generated.tag}: generated host is not a plain tag carrying light children`);
  }
  if (generatedDsdTemplate) {
    failures.push(
      `${generated.tag}: generated host received a DSD template (client-only boundary violated)`,
    );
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
  if (!generatedDecision) {
    failures.push(`${generated.tag}: no admission decision was emitted`);
  } else if (generatedDecision.renderPath !== 'client-only') {
    failures.push(
      `${generated.tag}: admission=${generatedDecision.renderPath}, expected client-only`,
    );
  } else if (generatedDecision.reason !== GENERATED_HOST_CLIENT_ONLY_REASON) {
    failures.push(
      `${generated.tag}: admission reason=${JSON.stringify(generatedDecision.reason)}, ` +
        `expected ${JSON.stringify(GENERATED_HOST_CLIENT_ONLY_REASON)}`,
    );
  }
  if (!plan.clientOnlyTags.includes(generated.tag)) {
    failures.push(`${generated.tag}: tag is not in the admission plan's client-only set`);
  }
  if (plan.renderableTags.includes(generated.tag)) {
    failures.push(
      `${generated.tag}: tag was admitted as server-rendered without entry-level DSD SSR`,
    );
  }

  // M11 complete vertical: the REAL build must serve the page's `ssr: true`
  // generated shadow host through the generated entry's static host import +
  // single-owner registration pairing + serializer nested seam + emitted
  // producer. Structural facts only (the byte-level escaping is pinned by the
  // Node vertical suite); the admission decision must be server-rendered.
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
  const generatedSsrIdMatches =
    generatedSsrOpenTag !== null &&
    new RegExp(`\\sid="${escapeRegExp(generatedSsr.id)}"`, 'i').test(generatedSsrOpenTag[1] ?? '');
  const generatedSsrDsdTemplate = /<template\s+shadowrootmode="open"/i.test(generatedSsrRegion);
  const generatedSsrTemplateClose = generatedSsrRegion.indexOf('</template>');
  const generatedSsrLightChild = generatedSsrRegion.indexOf(
    `<span slot="${generatedSsr.lightChildSlot}">`,
  );
  const generatedSsrLightChildAfterTemplate =
    generatedSsrTemplateClose >= 0 &&
    generatedSsrLightChild > generatedSsrTemplateClose &&
    generatedSsrTemplateClose < generatedSsrLightChild;
  const generatedSsrRawScriptAbsent = !generatedSsrRegion.includes('<script');
  // M09-2e / #1803 + P-1b: the shadow host's delivered sheets are canonical
  // marked links INSIDE the template (no JS required to apply them) — one per
  // delivered sheet, no duplicates. The generated entry's seeded per-tag list is
  // the build fact this asserts against, and the fixture's authored truth is
  // corpus.generatedSsrHost.styleDelivery (authored sheet + shared component
  // sheet).
  const styleLinkAnalysis = await assertGeneratedSsrStyleDelivery(
    distDir,
    corpus,
    styleLinkSeed,
    generatedSsrRegion,
    failures,
  );
  const generatedSsrDecision = decisions.get(generatedSsr.tag) ?? null;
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
      sharedComponentSheets: generatedSsr.styleDelivery.sharedComponentSheets,
    },
    admission: generatedSsrDecision
      ? { renderPath: generatedSsrDecision.renderPath, reason: generatedSsrDecision.reason }
      : null,
  };
  if (!generatedSsrTagPresent) {
    failures.push(`${generatedSsr.tag}: ssr:true generated host tag missing from SSR HTML`);
  }
  if (!generatedSsrIdMatches) {
    failures.push(
      `${generatedSsr.tag}: generated host id is not ${JSON.stringify(generatedSsr.id)} in SSR HTML`,
    );
  }
  if (!generatedSsrDsdTemplate) {
    failures.push(
      `${generatedSsr.tag}: ssr:true generated host has no canonical DSD template in the real build`,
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
  if (!generatedSsrDecision) {
    failures.push(`${generatedSsr.tag}: no admission decision was emitted`);
  } else if (generatedSsrDecision.renderPath !== 'ssr+client') {
    failures.push(
      `${generatedSsr.tag}: admission=${generatedSsrDecision.renderPath}, expected ssr+client`,
    );
  }

  if (failures.length > 0) {
    throw new Error(`SSR interoperability mismatches:\n- ${failures.join('\n- ')}`);
  }
  return {
    htmlPath: 'dist/index.html',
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
