#!/usr/bin/env node
// Stage modules behind one qualification run (ADR-0189 file-size split): corpus-schema owns the types/validators, cem-generator the derived CEM, app-staging the temporary app, ssr-verify the SSR facts, browser-verify the page probes (its in-page probe script and host-capture script are their own modules), generated-host-negatives the failing controls. This entry keeps the run and the evidence shape, and re-exports the surface its tests consume.
/**
 * Web Components interoperability qualification (#1175).
 *
 * This is a qualification harness, not an Element-core adapter. It validates
 * the compiler-facing CEM artifact, builds a temporary OpenElement app from
 * the owned corpus, and probes the browser's native Custom Element contract.
 * Unknown SSR capability is deliberately classified as client-only; there is
 * no framework fallback or second rendering path in this harness.
 *
 * Artifact consumption: this fixture consumes workspace SOURCE artifacts —
 * the temporary app aliases every workspace package to its in-repo source and
 * builds with the in-repo Router build CLI.
 *
 * Single source of truth: corpus.json is the canonical corpus. The CEM
 * artifact (compiler-output.cem.json) and the qualification evidence
 * (interop-evidence.json) are GENERATED artifacts, regenerated on every run
 * into the temporary work directory — they are gitignored and must never be
 * committed as a second hand-written source of truth.
 */

import { rm, writeFile } from 'node:fs/promises';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { jsonText, readJson } from '../../lib/qualify-harness/json-file.ts';
import { pathFromRoot } from '../../lib/qualify-harness/scaffold-app.ts';
import { prepareInteropApp } from './app-staging.ts';
import { verifyBrowser } from './browser-verify.ts';
import { classifySsrCapability, generateCemManifest } from './cem-generator.ts';
import {
  browserNames,
  customElementTags,
  equalArrays,
  requiredPlacements,
  requiredProbes,
  validateCemManifest,
  validateCorpusConfig,
} from './corpus-schema.ts';
import type {
  BrowserEvidence,
  BrowserName,
  CorpusConfig,
  InteropCorpus,
  InteropQualificationEvidence,
  SsrCapabilityDecision,
} from './corpus-schema.ts';
import { verifyGeneratedSsrHostNegatives } from './generated-host-negatives.ts';
import { verifySsr } from './ssr-verify.ts';

const defaultFixtureRoot = new URL('./', import.meta.url);

/**
 * Load and validate the deterministic interop corpus, then regenerate and
 * validate its derived CEM artifact.
 */
export async function loadInteropCorpus(
  root: URL | string = defaultFixtureRoot,
): Promise<InteropCorpus> {
  const configPath = pathFromRoot(root, 'corpus.json');
  const config = await readJson<unknown>(configPath);
  const configErrors = validateCorpusConfig(config);
  if (configErrors.length > 0) {
    throw new Error(`Invalid interop corpus:\n- ${configErrors.join('\n- ')}`);
  }
  const typedConfig = config as CorpusConfig;
  const cem = generateCemManifest(typedConfig.components);
  const cemErrors = validateCemManifest(cem);
  if (cemErrors.length > 0) {
    throw new Error(`Invalid regenerated CEM output:\n- ${cemErrors.join('\n- ')}`);
  }
  const expectedTags = typedConfig.components.map((component) => component.tag);
  const actualTags = customElementTags(cem);
  if (!equalArrays(actualTags, expectedTags)) {
    throw new Error(
      `CEM tags ${JSON.stringify(actualTags)} do not match corpus tags ${JSON.stringify(
        expectedTags,
      )}`,
    );
  }
  return { ...typedConfig, cem };
}

async function qualify(
  root: URL | string = defaultFixtureRoot,
): Promise<InteropQualificationEvidence> {
  const corpus = await loadInteropCorpus(root);
  const admission = Object.fromEntries(
    corpus.components.map((component) => [component.tag, classifySsrCapability(undefined)]),
  ) as Record<string, SsrCapabilityDecision>;
  const tmpRoot = await mkdtemp(join(tmpdir(), 'openelement-web-component-interop-'));
  const keep = process.env.OPEN_ELEMENT_KEEP_INTEROP === '1';
  try {
    const appDir = await prepareInteropApp(tmpRoot, root);
    const ssr = await verifySsr(appDir, corpus);
    const browsers = {} as Record<BrowserName, BrowserEvidence>;
    for (const browserName of browserNames) {
      browsers[browserName] = await verifyBrowser(join(appDir, 'dist'), corpus, browserName);
    }
    const generatedSsrHostNegatives = await verifyGeneratedSsrHostNegatives(
      join(appDir, 'dist'),
      corpus,
      browserNames,
    );
    const evidence: InteropQualificationEvidence = {
      schemaVersion: 1,
      source: 'tests/fixtures/web-component-interop/qualify.ts',
      corpus: {
        frameworks: corpus.components.map((component) => component.framework),
        componentCount: corpus.components.length,
        probes: [...requiredProbes],
        placements: [...requiredPlacements],
      },
      cem: {
        schemaVersion: corpus.cem.schemaVersion,
        tags: customElementTags(corpus.cem),
      },
      ssr,
      admission,
      browsers,
      generatedSsrHostNegatives,
    };
    // Generated artifacts land in the temporary work directory only: the CEM
    // is regenerated from corpus.json and the evidence is regenerated on
    // every run. Neither is committed (see .gitignore).
    await writeFile(join(tmpRoot, 'compiler-output.cem.json'), jsonText(corpus.cem));
    await writeFile(join(tmpRoot, 'interop-evidence.json'), jsonText(evidence));
    console.log(JSON.stringify(evidence, null, 2));
    console.log('Web Components interoperability qualification passed');
    return evidence;
  } finally {
    if (keep) console.log(`Keeping interop temporary app at ${tmpRoot}`);
    else await rm(tmpRoot, { recursive: true });
  }
}

if (import.meta.main) {
  await qualify();
}

export type {
  BrowserEvidence,
  BrowserName,
  GeneratedHostConfig,
  GeneratedHostSsrEvidence,
  GeneratedSsrHostBrowserEvidence,
  GeneratedSsrHostConfig,
  GeneratedSsrHostNegativeEvidence,
  GeneratedSsrHostSsrEvidence,
  InteropCemManifest,
  InteropComponent,
  InteropCorpus,
  InteropFramework,
  InteropPlacement,
  InteropProbe,
  InteropQualificationEvidence,
  SsrCapabilityDecision,
  SsrEvidence,
} from './corpus-schema.ts';
export { validateCemManifest } from './corpus-schema.ts';
export { classifySsrCapability, generateCemManifest } from './cem-generator.ts';
export { verifyBrowser } from './browser-verify.ts';
export { verifyGeneratedSsrHostNegatives } from './generated-host-negatives.ts';
