#!/usr/bin/env node
/**
 * Third-party Web Components qualification fixture.
 *
 * The packed Create CLI generates the app. The app installs candidate
 * framework archives and pinned libraries, then runs its own Router CLI.
 * Repository helpers inspect the resulting build outside the consumer.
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
import { formatJson } from '@openelement/element/internal/build-utils';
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
import { verifyAdapter } from './qualify-adapter.ts';
import { measureDelivery } from './qualify-delivery.ts';
import { verifyBrowser } from './qualify-browser.ts';
import { prepareFixtureApp, verifySsrHtml } from './qualify-ssr.ts';
import { isMainModule } from '../../../tools/lib/is-main-module.ts';

async function main(): Promise<void> {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'openelement-third-party-wc-'));
  const keep = process.env.OPEN_ELEMENT_KEEP_THIRD_PARTY_WC_SMOKE === '1';
  try {
    const appDir = await prepareFixtureApp(tmpRoot);
    await verifySsrHtml(appDir);
    const distDir = join(appDir, 'dist');
    const { root: publicDir, files } = checkPublishOutput(distDir);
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
    // Preserve the historical single-engine fields for report readers.
    // Contract checks and tier decisions below use every selected engine.
    const referenceName = perEngine.chromium ? 'chromium' : engines[0]!;
    const reference = perEngine[referenceName]!;
    const { capabilities: browser, slotFirst, lateHosts } = reference;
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

      for (const engine of engines) {
        const capabilities = perEngine[engine]!.capabilities[entry.tag];
        if (!capabilities) {
          failures.push(`${engine} ${entry.tag}: missing browser probes`);
          continue;
        }
        for (const key of [
          'registered',
          'upgraded',
          'shadowRoot',
          'slotContent',
          'attributeProperty',
          'eventObserved',
        ] as const) {
          if (capabilities[key] === false) failures.push(`${engine} ${entry.tag}: ${key} failed`);
        }
      }
      const browserCapabilities = browser[entry.tag];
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
      throw new Error(`Component corpus mismatches:\n- ${failures.join('\n- ')}`);
    }

    const hash = async (text: string): Promise<string> =>
      [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))]
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    const delivery = await measureDelivery(
      appDir,
      publicDir,
      files,
      Object.fromEntries(engines.map((engine) => [engine, perEngine[engine]!.scripts])),
    );
    // Per-placement evidence. The ordinary static route still emits opaque hosts.
    const adapter = await verifyAdapter(appDir, engines);
    const tierReport = {
      adapter,
      delivery,
      schemaVersion: 1,
      basis: `Observed SSR HTML and upgrade probes in ${engines.join(', ')}`,
      evidenceIdentity: {
        candidateSha: process.env.CANDIDATE_SHA ?? null,
        htmlSha256: await hash(html),
        entrySha256: await hash(entryJs),
        node: process.version,
        chromium: perEngine.chromium?.browserVersion ?? null,
        engines: Object.fromEntries(
          engines.map((engine) => [engine, perEngine[engine]!.browserVersion]),
        ),
      },
      entries: entries
        .filter((entry) => entry.tag !== 'wc-fixture')
        .map((entry) => {
          const t0Failures: string[] = [];
          if (!entry.ssrForm.tagPresent) t0Failures.push('host missing from SSR');
          if (entry.ssrForm.dsdTemplate) t0Failures.push('unexpected foreign DSD');
          const hasChild = entry.ssrForm.lightDomChildren.length > 0;
          if (!hasChild) t0Failures.push('no authored child to demonstrate slot-first content');
          for (const engine of engines) {
            const { slotFirst, capabilities } = perEngine[engine]!;
            const slot = slotFirst[entry.tag];
            const fail = (reason: string) => t0Failures.push(`${engine}: ${reason}`);
            if (!slot?.undefinedStyle || !slot.definedStyle)
              fail(':defined styling transition not proved');
            if (!slot?.capturedBeforeUpgrade) fail('pre-upgrade identity not captured');
            else if (!slot.hostPreserved) fail('host identity lost on upgrade');
            else if (hasChild && !slot.identityPreserved) fail('child identity lost on upgrade');
            if (hasChild && !slot?.contentWithoutJs) fail('slot-first no-JS content not proved');
            if (hasChild && !capabilities[entry.tag].slotContent)
              fail('slot projection not proved');
          }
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
              slotFirst: slotFirst[entry.tag] ?? null,
              perEngine: Object.fromEntries(
                engines.map((engine) => [
                  engine,
                  {
                    ...(entry.tag === 'sl-switch'
                      ? { switchSnapshot: perEngine[engine]!.switchSnapshot }
                      : {}),
                    browser: perEngine[engine]!.capabilities[entry.tag],
                    slotFirst: perEngine[engine]!.slotFirst[entry.tag] ?? null,
                  },
                ]),
              ),
            },
            higherTiers: {
              T1:
                entry.tag !== 'sl-switch'
                  ? 'not run'
                  : engines.every((engine) => perEngine[engine]!.switchSnapshot.preserved)
                    ? 'upgrade probe only; qualification incomplete'
                    : 'denied: DSD upgrade failed single-control identity or live state',
              T2:
                entry.tag === adapter.tag
                  ? adapter.highestPassedTier
                    ? 'T2 on /buy only'
                    : 'partial engine coverage on /buy'
                  : entry.tag === 'sl-button'
                    ? 'T0 fallback on /buy: ' + adapter.downgrades.shoelace
                    : 'not run',
              T3: 'not applicable to foreign tag',
            },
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
      `third-party Web Components diagnostic completed: ${t0Proved}/${tierReport.entries.length} T0 proved; T1 switch upgrade probe only; Material button on /buy: ${adapter.highestPassedTier ?? 'partial'}`,
    );
  } finally {
    if (keep) {
      console.log(`Keeping third-party WC qualification project at ${tmpRoot}`);
    } else {
      await rm(tmpRoot, { recursive: true });
    }
  }
}

if (isMainModule(import.meta)) {
  await main();
}
