#!/usr/bin/env node
// Module split (ADR-0189): the per-component-kind qualification pins (tag presence, DSD, event binding, admission decision, browser capability evidence) are collected across one build-and-probe pipeline that shares the fixture app, so the pipeline stays one entry — with its corpus, browser probes and scaffold/SSR stage in sibling modules; the boundary is unchanged: workspace SOURCE for the framework, pinned npm packages (Shoelace, Material Web, FAST, Ionic/Stencil, Lit) for the third-party components, exactly as a real application consumes them.
/**
 * Third-party Web Components qualification fixture.
 *
 * Artifact consumption: this fixture consumes workspace SOURCE artifacts. The
 * runner generates a fresh app with packages/create into a temp directory,
 * aliases every workspace package to its in-repo source (`link:` entries in
 * the app package.json plus a `resolve.alias` block in the Vite config),
 * copies the fixture sources from ./app in,
 * and builds with the in-repo Router build CLI. The third-party libraries
 * (Shoelace, Material Web, FAST, Ionic/Stencil, Lit) are consumed as pinned
 * npm packages, exactly as a real application would consume them.
 *
 * The qualification pins, per consumed third-party Web Component kind:
 * - tag presence and authored literal attributes in the SSG HTML,
 * - authored light-DOM children surviving verbatim for the slot-first
 *   probes; other client-only labels are stamped at island activation,
 * - presence/absence of a DSD `<template shadowrootmode>` per component kind,
 * - the data-eid event-binding attribute (v0.44: never — the legacy
 *   marker-based event binding was replaced by compiled event Parts claimed
 *   in place, and foreign hosts are opaque to the compiler),
 * - the admission decision the build's ssrAdmissionPlan assigned
 *   ('unscanned' when the tag never enters the scan; #979/0.43.0-alpha.2
 *   records consumed foreign tags as explicit source:'foreign' client-only
 *   decisions, so corpus tags now classify as 'client-only'),
 * - browser-level capability evidence (registration, upgrade, shadow root,
 *   slot projection, attribute/property reflection, composed events,
 *   hydration safety) including interaction event propagation,
 * - metadata availability per library (CEM / Stencil collection manifest).
 *
 * The point is pinning each library's observed behavior as a known form, not
 * asserting one specific form is 'correct'.
 *
 * Prints the deterministic record to stdout. CI may retain ordinary job
 * output; generated evidence is not committed to the product repository.
 */

import { mkdir, readFile, rm, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { formatJson } from '@openelement/element/build-utils';
import { checkPublishOutput } from '../../../packages/router/src/vite/internal/publish-manifest.ts';
import { extractSsrAdmissionPlan } from '../../lib/qualify-harness/admission-plan.ts';
import type { QualifyBrowserName } from '../../lib/qualify-harness/drive-chromium.ts';
import process from 'node:process';
import {
  CORPUS,
  METADATA_PROBES,
  THIRD_PARTY_IMPORTS,
  observeSsrForm,
  pathExists,
  resolveEngines,
} from './qualify-corpus.ts';
import { verifyBrowser } from './qualify-browser.ts';
import { prepareFixtureApp, verifySsrHtml } from './qualify-ssr.ts';

async function main(): Promise<void> {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'openelement-third-party-wc-'));
  const keep = process.env.OPEN_ELEMENT_KEEP_THIRD_PARTY_WC_SMOKE === '1';
  try {
    const appDir = await prepareFixtureApp(tmpRoot);
    await verifySsrHtml(appDir);
    const distDir = join(appDir, 'dist');
    const { root: publicDir } = checkPublishOutput(distDir);
    const html = await readFile(join(publicDir, 'third-party-wc', 'index.html'), 'utf8');
    const entryJs = await readFile(join(distDir, 'server', 'entry.js'), 'utf8');
    const plan = extractSsrAdmissionPlan(entryJs);
    const decisionByTag = new Map(plan.decisions.map((d) => [d.tagName, d]));
    // Build once, then run the same probes on every contract engine. The
    // harness throws inside verifyBrowser when a contract assertion fails, so
    // a gap on ANY engine fails the run; what the record adds is the per-engine
    // detail, so a difference is readable instead of being averaged away.
    const engines = resolveEngines();
    const perEngine: Partial<
      Record<QualifyBrowserName, Awaited<ReturnType<typeof verifyBrowser>>>
    > = {};
    for (const engine of engines) {
      perEngine[engine] = await verifyBrowser(publicDir, engine);
    }
    // The advisory tier report keeps its historical basis — SSR HTML observed
    // once, plus the reference engine's upgrade probes — so its numbers stay
    // comparable with earlier runs. Per-engine evidence lives beside it.
    const reference = perEngine.chromium ?? perEngine[engines[0]!]!;
    const { capabilities: browser, slotFirst, browserVersion, lateHosts } = reference;
    const metadataProbes = await Promise.all(
      METADATA_PROBES.map(async (probe) => ({
        library: probe.library,
        format: probe.format,
        path: probe.path.replace(/^node_modules\//, ''),
        available: await pathExists(join(appDir, probe.path)),
        expected: probe.expected,
      })),
    );

    const failures: string[] = [];
    for (const probe of metadataProbes) {
      if (probe.available !== probe.expected) {
        failures.push(
          `${probe.library}: ${probe.format} availability=${probe.available}, expected ${probe.expected}`,
        );
      }
    }
    const entries = CORPUS.map((entry) => {
      const form = observeSsrForm(html, entry);
      const decision = decisionByTag.get(entry.tag);
      const admission = decision
        ? { renderPath: decision.renderPath, reason: decision.reason }
        : { renderPath: 'unscanned', reason: 'tag never enters the island scan' };

      const e = entry.expect;
      if (!form.tagPresent) failures.push(`${entry.tag}: tag missing from SSR HTML`);
      if (form.lightDomChildren.length !== e.lightDomChildren.length) {
        failures.push(
          `${entry.tag}: light-DOM children ${JSON.stringify(form.lightDomChildren)} != expected ${JSON.stringify(
            e.lightDomChildren,
          )}`,
        );
      }
      if (form.dsdTemplate !== e.dsdTemplate) {
        failures.push(`${entry.tag}: dsdTemplate=${form.dsdTemplate}, expected ${e.dsdTemplate}`);
      }
      if (form.dataEid !== e.dataEid) {
        failures.push(`${entry.tag}: dataEid=${form.dataEid}, expected ${e.dataEid}`);
      }
      if (admission.renderPath !== e.admission) {
        failures.push(
          `${entry.tag}: admission=${admission.renderPath} (${admission.reason}), expected ${e.admission}`,
        );
      }

      const browserCapabilities = browser[entry.tag];
      if (
        !browserCapabilities ||
        !browserCapabilities.registered ||
        !browserCapabilities.upgraded ||
        !browserCapabilities.shadowRoot ||
        browserCapabilities.slotContent === false ||
        browserCapabilities.attributeProperty === false ||
        browserCapabilities.eventObserved === false
      ) {
        failures.push(`${entry.tag}: one or more browser capability probes failed`);
      }
      return {
        tag: entry.tag,
        library: entry.library,
        metadata: entry.metadata,
        admission,
        ssrForm: form,
        browserCapabilities,
      };
    });

    if (failures.length > 0) {
      throw new Error(`SSR corpus mismatches:\n- ${failures.join('\n- ')}`);
    }

    const hash = async (text: string): Promise<string> =>
      [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    const tierReport = {
      schemaVersion: 1,
      basis: 'observed SSR HTML and Chromium upgrade; not an adapter declaration',
      evidenceIdentity: {
        candidateSha: process.env.CANDIDATE_SHA ?? null,
        htmlSha256: await hash(html),
        entrySha256: await hash(entryJs),
        node: process.version,
        chromium: browserVersion,
        engines: Object.fromEntries(
          engines.map((engine) => [engine, perEngine[engine]!.browserVersion]),
        ),
      },
      entries: entries
        .filter((entry) => entry.tag !== 'wc-fixture')
        .map((entry) => {
          const slot = slotFirst[entry.tag];
          const t0Failures = [
            ...(!entry.ssrForm.tagPresent ? ['host missing from SSR'] : []),
            ...(entry.ssrForm.dsdTemplate ? ['unexpected foreign DSD'] : []),
            ...(!slot?.contentWithoutJs ? ['slot-first no-JS content not proved'] : []),
            ...(!slot?.undefinedStyle || !slot?.definedStyle
              ? [':defined styling transition not proved']
              : []),
            ...(!slot?.capturedBeforeUpgrade
              ? ['pre-upgrade identity not captured']
              : !slot.identityPreserved
                ? ['host or child identity lost on upgrade']
                : []),
            // 'browser upgrade not proved' covers the upgrade probes only.
            // Hydration-safety nullness (a capture gap) and a real identity
            // loss are both already reported above — counting them here again
            // would double-charge a single missing probe as a failed upgrade.
            ...(!entry.browserCapabilities.registered || !entry.browserCapabilities.upgraded
              ? ['browser upgrade not proved']
              : []),
          ];
          return {
            tag: entry.tag,
            resolvedLibrary:
              THIRD_PARTY_IMPORTS[entry.library as keyof typeof THIRD_PARTY_IMPORTS] ??
              entry.library,
            highestPassedTier: t0Failures.length === 0 ? 'T0' : null,
            t0Failures,
            t0Stimulus:
              entry.tag === 'wc-lit-host'
                ? 'unavailable: this host has no slot for an authored child'
                : entry.tag === 'md-outlined-text-field' || entry.tag === 'md-switch'
                  ? 'named icon slot (not a default text-label slot)'
                  : 'authored label or content slot',
            observations: {
              ssrForm: entry.ssrForm,
              browser: entry.browserCapabilities,
              slotFirst: slot ?? null,
              perEngine: Object.fromEntries(
                engines.map((engine) => [
                  engine,
                  {
                    browser: perEngine[engine]!.capabilities[entry.tag],
                    slotFirst: perEngine[engine]!.slotFirst[entry.tag] ?? null,
                  },
                ]),
              ),
            },
            higherTiers: { T1: 'not run', T2: 'not run', T3: 'not applicable to foreign tag' },
          };
        }),
    };
    const record = {
      schemaVersion: 2,
      // No timestamp: output stays deterministic and diffable in CI logs.
      source: 'tests/fixtures/third-party-web-components/qualify.ts',
      note: 'Pins admission, SSR form, metadata availability, and browser interoperability probes; client-only is an explicit supported path, not an SSR claim.',
      metadataProbes,
      entries,
      slotFirst,
      // The late-host contract, as durable evidence: which creators' islands
      // upgraded after page ready, what the closed-root gap looks like from the
      // outside, that an unhosted island cost zero fetches while island chunks
      // did load, and exactly what the runtime said it gave up on.
      lateHosts,
      // Which engines actually ran, and the contract-level result on each. The
      // full per-engine probe detail sits in `engines` so a capability that one
      // engine lacks is recorded rather than promoted or hidden.
      contractEngines: engines,
      engines: Object.fromEntries(
        engines.map((engine) => {
          const evidence = perEngine[engine]!;
          return [
            engine,
            {
              browserVersion: evidence.browserVersion,
              lateHost: evidence.lateHosts,
              capabilities: evidence.capabilities,
              slotFirst: evidence.slotFirst,
            },
          ];
        }),
      ),
      tierReport,
    };
    const reportPath = process.env.OPEN_ELEMENT_TIER_REPORT;
    if (reportPath) {
      await mkdir(dirname(reportPath), { recursive: true });
      await writeFile(reportPath, formatJson(tierReport));
    }
    console.log(JSON.stringify(record, null, 2));
    const t0Proved = tierReport.entries.filter((entry) => entry.highestPassedTier === 'T0').length;
    console.log(
      `third-party Web Components diagnostic completed: ${t0Proved}/${tierReport.entries.length} T0 proved; T1/T2 not run`,
    );
  } finally {
    if (keep) {
      console.log(`Keeping third-party WC qualification project at ${tmpRoot}`);
    } else {
      await rm(tmpRoot, { recursive: true });
    }
  }
}

if (import.meta.main) {
  await main();
}
