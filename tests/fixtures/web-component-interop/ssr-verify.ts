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

export async function verifySsr(appDir: string, corpus: InteropCorpus): Promise<SsrEvidence> {
  const distDir = join(appDir, 'dist');
  const html = await readRootPageHtml(distDir);
  const entryPath = await findServerEntry(distDir);
  const plan = extractSsrAdmissionPlan(await readFile(entryPath, 'utf8'));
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
  // M09-2e / #1803: the shadow host's declared sheet must be a canonical marked
  // link INSIDE the template (no JS required to apply it), exactly once.
  const generatedSsrTemplateOpenIndex = generatedSsrRegion.search(/<template\b/i);
  const styleLinkMatches = [
    ...generatedSsrRegion.matchAll(/<link\b[^>]*data-oe-static-styles[^>]*>/gi),
  ].map((match) => match[0]);
  const styleLinkHref =
    styleLinkMatches.length === 1
      ? (/\shref="([^"]+)"/i.exec(styleLinkMatches[0]!)?.[1] ?? null)
      : null;
  const styleLinkInsideTemplate =
    styleLinkMatches.length === 1 &&
    generatedSsrTemplateOpenIndex >= 0 &&
    generatedSsrTemplateClose > generatedSsrTemplateOpenIndex &&
    generatedSsrRegion.indexOf(styleLinkMatches[0]!) > generatedSsrTemplateOpenIndex &&
    generatedSsrRegion.indexOf(styleLinkMatches[0]!) < generatedSsrTemplateClose;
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
      count: styleLinkMatches.length,
      href: styleLinkHref,
      insideTemplate: styleLinkInsideTemplate,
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
  if (styleLinkMatches.length !== 1) {
    failures.push(
      `${generatedSsr.tag}: the DSD template must declare exactly one marked stylesheet link, ` +
        `saw ${styleLinkMatches.length}`,
    );
  }
  if (!styleLinkInsideTemplate) {
    failures.push(
      `${generatedSsr.tag}: the marked stylesheet link is not inside the DSD template ` +
        `(href=${JSON.stringify(styleLinkHref)})`,
    );
  }
  if (
    styleLinkHref === null ||
    !styleLinkHref.includes('/client/assets/') ||
    !styleLinkHref.endsWith('.css')
  ) {
    failures.push(
      `${generatedSsr.tag}: the marked stylesheet link does not name an emitted client asset ` +
        `(href=${JSON.stringify(styleLinkHref)})`,
    );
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
