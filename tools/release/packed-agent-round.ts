/**
 * Agent-workflow packed-consumer qualification (#1617, alpha15 A8) — the
 * break/fix round.
 *
 * The packed-consumer family already qualifies each SURFACE (starter, ui
 * appliance, element, router, uno) as a consumer. This round qualifies a
 * different actor: a coding agent that has **no repository access** — only the
 * packed tarballs it installed, the public build CLI's own output, and the
 * public docs site. The round is therefore not a smoke test of the happy path;
 * it is a proof that a deliberately broken app can be diagnosed and repaired
 * from public artifacts alone:
 *
 *   1. **Break** — the scaffold's app is extended with a documented failure
 *      class: a generated component whose `defineIslandConfig` sidecar carries
 *      `styles` as an inline sheet string instead of the admitted array of
 *      relative `.css` specifiers. The router refuses the shape when the
 *      module is evaluated (`OE_ISLAND_DESCRIPTOR_SHAPE`), and the
 *      diagnostic's own message names the admitted form.
 *   2. **Diagnose** — the app's own packed build CLI runs with the #1612
 *      machine-readable exit (`--diagnostics-file=<path>`); the report is
 *      parsed with the public `parseDiagnosticReport`
 *      (`@openelement/protocol/diagnostics`) — never by grepping the human log.
 *   3. **Derive the fix from public artifacts alone** — the diagnostic's own
 *      message carries the migration recipe, and the public error reference
 *      (`/errors` on the docs site) must document the code it names. Both are
 *      required: a failure whose output carries no fix hint fails the round,
 *      and so does a docs page that does not resolve the code. The caller
 *      serves the CANDIDATE'S OWN docs build as the round's origin (the
 *      `docsOrigin` mirror option), so the page the code resolves on is the
 *      one this release ships; an explicit env override points the round at
 *      any other origin (a staged site, a mirror) without changing the
 *      assertion.
 *   4. **Repair and re-qualify** — the fix the public artifacts prescribe is
 *      applied (the sheet moves to a real `.css` file and is arrayed), the
 *      build must go clean, and the authored rule must actually reach the
 *      built output. A "fix" that builds green while dropping the stylesheet
 *      is not a fix.
 *
 * Failure attribution for the docs lookup (the round's only network input):
 *   - **docs origin unreachable (external)** — DNS/TLS/timeout/connection
 *     failure before any page is read. This says nothing about the candidate;
 *     it fails as DocsUnreachableError so the gate log can attribute the red to
 *     an external outage instead of a candidate defect.
 *   - **the docs page exists but does not carry the code (candidate defect)** —
 *     the origin answered, but the page is missing or lacks the code's entry.
 *     This is a candidate/public-artifact defect and always fails; it is never
 *     converted into a skip. An explicit offline run may skip only the first
 *     class (`docsWhenUnreachable: 'skip'`).
 *
 * Nothing in steps 1-4 reads the repository: every input is the installed app
 * tree, the build's own output, or the public docs origin. The caller
 * (`consumer-packaged-starter.ts`) re-asserts the closed world — no consumer
 * module may resolve into this checkout — immediately before the round runs.
 *
 * Placement: the round rides the existing packed-consumer gate family
 * (`@openelement/tools-release#consumer:packaged`, inside `gate:packed`), on
 * the already-installed packed starter, so it adds no CI lane and no install.
 */

import { existsSync } from 'node:fs';
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  ParsedDiagnosticEnvelope,
  ParsedDiagnosticReport,
} from '@openelement/protocol/diagnostics';
import type {
  AgentRoundOptions,
  AgentRoundTranscript,
  StyleFixPlan,
} from './packed-agent-round-contract.ts';
import {
  AGENT_DIAGNOSTICS_FILE,
  AGENT_PROBE_COMPONENT,
  AGENT_PROBE_MARKER,
  AGENT_PROBE_SHEET,
  AGENT_PROBE_TAG,
  AGENT_ROUND_CODE,
  AgentRoundError,
  DEFAULT_DOCS_ORIGIN,
  DOCS_ERROR_REFERENCE_PATH,
  DOCS_FETCH_TIMEOUT_MS,
  DocsUnreachableError,
} from './packed-agent-round-contract.ts';
import {
  PROBE_SHEET_SOURCE,
  breakAppWithRefusedStyleSource,
  fixRecipeOf,
  fixedComponentSource,
  readBuildDiagnosticsReport,
  writeAppFile,
} from './packed-agent-round-probe.ts';

/** The documented failure the round qualifies: one error envelope, with its fix. */
export interface QualifiedFailure {
  diagnostic: ParsedDiagnosticEnvelope;
  fixHint: string;
}

/**
 * Assert the broken build failed the documented way: a failing report carrying
 * the expected code at error severity, with the fix hint in the output.
 */
export function qualifyBrokenBuildFailure(report: ParsedDiagnosticReport): QualifiedFailure {
  if (report.ok) {
    throw new AgentRoundError(
      'the deliberately broken app built clean — the refused style source did not fail the build, ' +
        'so there is no break/fix round to qualify',
    );
  }
  const diagnostic = report.diagnostics.find(
    (candidate) => candidate.code === AGENT_ROUND_CODE && candidate.severity === 'error',
  );
  if (diagnostic === undefined) {
    throw new AgentRoundError(
      `the broken build reported no ${AGENT_ROUND_CODE} error; codes seen: ` +
        `${report.diagnostics.map((candidate) => candidate.code).join(', ') || '<none>'}`,
    );
  }
  return { diagnostic, fixHint: fixRecipeOf(diagnostic) };
}

/**
 * Turn the diagnostic into the fix to apply. The paths are the probe's own —
 * the recipe is read out of the output, the file names are the harness's.
 */
export function deriveStyleFixPlan(diagnostic: ParsedDiagnosticEnvelope): StyleFixPlan {
  if (diagnostic.code !== AGENT_ROUND_CODE) {
    throw new AgentRoundError(
      `expected a ${AGENT_ROUND_CODE} refusal to repair, got ${diagnostic.code}`,
    );
  }
  fixRecipeOf(diagnostic);
  return {
    sheetPath: AGENT_PROBE_SHEET,
    stylesSpecifier: './agent-probe-card.css',
  };
}

/** Apply the prescribed fix: write the sheet, rewrite the component. */
export async function applyDocumentedFix(appDir: string, plan: StyleFixPlan): Promise<void> {
  await writeAppFile(appDir, plan.sheetPath, PROBE_SHEET_SOURCE);
  await writeAppFile(appDir, AGENT_PROBE_COMPONENT, fixedComponentSource(plan));
}

export interface DocsResolution {
  /** The final page URL (redirects followed). */
  pageUrl: string;
  /** The page URL pinned to the failing code's entry. */
  anchorUrl: string;
  status: number;
}

/**
 * Resolve the docs page the failing code is documented on.
 *
 * Two failure classes, deliberately kept distinct:
 *   - the origin cannot be reached at all (fetch rejects, DNS/TLS/connection,
 *     or the bounded timeout elapses) -> DocsUnreachableError, labelled
 *     "docs origin unreachable (external)": an availability failure that says
 *     nothing about the candidate;
 *   - the origin answers but the page is missing (non-200) or resolves without
 *     the code's entry -> AgentRoundError, labelled "candidate defect": the
 *     public documentation surface is reachable but does not carry the fix, so
 *     the positive assertion fails exactly as before and can never be skipped.
 */
export async function resolveFailureDocsPage(options: {
  code: string;
  origin: string;
  fetchImpl: typeof fetch;
}): Promise<DocsResolution> {
  const pageUrl = new URL(DOCS_ERROR_REFERENCE_PATH, options.origin).href;
  let response: Response;
  try {
    response = await options.fetchImpl(pageUrl, {
      redirect: 'follow',
      headers: { accept: 'text/html' },
      signal: AbortSignal.timeout(DOCS_FETCH_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new DocsUnreachableError(
      `docs origin unreachable (external): ${pageUrl} could not be read within ` +
        `${DOCS_FETCH_TIMEOUT_MS}ms — this is a docs-site availability failure, not evidence ` +
        `about the candidate. ${(cause as Error).message}`,
    );
  }
  if (response.status !== 200) {
    throw new AgentRoundError(
      `candidate defect: the docs page for ${options.code} does not resolve — answered HTTP ` +
        `${response.status} (${pageUrl}); the fix's documentation is not readable. The docs ` +
        'origin answered, so this is not an external outage',
    );
  }
  const html = await response.text();
  if (!new RegExp(`id="${options.code}"`).test(html)) {
    throw new AgentRoundError(
      `the docs page exists but does not carry the code (candidate defect): ${pageUrl} does not ` +
        `document ${options.code}; the failure's fix cannot be resolved from the public docs. ` +
        'The docs origin answered, so this is not an external outage',
    );
  }
  return { pageUrl, anchorUrl: `${pageUrl}#${options.code}`, status: response.status };
}

async function walkFiles(root: string): Promise<string[]> {
  const entries = await readdir(root, { recursive: true });
  return entries.map((entry) => join(root, entry));
}

/**
 * Material proof the repaired build really delivered the style source: the
 * authored selector must be present in an emitted `.css` asset or in a
 * document's own style block, and the probe page must carry the rendered copy.
 * A green exit that dropped the sheet is not a fixed app.
 */
export async function assertRepairedOutput(appDir: string): Promise<string> {
  const dist = join(appDir, 'dist');
  if (!existsSync(dist)) {
    throw new AgentRoundError('the repaired build emitted no dist/ directory');
  }
  const files = await walkFiles(dist);
  const page = files.find((file) => file.endsWith(join('agent-probe', 'index.html')));
  if (page === undefined) {
    throw new AgentRoundError(
      'the repaired build emitted no agent-probe page — the probe route was not rendered',
    );
  }
  const pageHtml = await readFile(page, 'utf8');
  if (!pageHtml.includes(AGENT_PROBE_MARKER)) {
    throw new AgentRoundError(
      `the repaired agent-probe page does not carry the probe copy (${AGENT_PROBE_MARKER})`,
    );
  }
  const styleBlocks = [...pageHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map(
    (match) => match[1] ?? '',
  );
  const tokenInPage = styleBlocks.some((block) => block.includes(`.${AGENT_PROBE_TAG}`));
  if (tokenInPage) return `${page} (inline marked style block)`;
  for (const file of files) {
    if (!file.endsWith('.css')) continue;
    const css = await readFile(file, 'utf8');
    if (css.includes(`.${AGENT_PROBE_TAG}`)) return file;
  }
  throw new AgentRoundError(
    `the repaired build delivered no rule for .${AGENT_PROBE_TAG} — neither an emitted .css asset ` +
      'nor a document style block carries the authored selector',
  );
}

/** Remove the diagnostics document so the next build's exit writes fresh. */
async function clearDiagnosticsFile(appDir: string): Promise<void> {
  await rm(join(appDir, AGENT_DIAGNOSTICS_FILE), { force: true });
}

/**
 * Run the break/fix round against an installed packed consumer app.
 *
 * The build CLI is driven exactly as an adopter would drive it — the app's own
 * `oe` bin through `npm exec`, with the documented `--diagnostics-file` flag.
 */
export async function runAgentWorkflowRound(
  options: AgentRoundOptions,
): Promise<AgentRoundTranscript> {
  const log = options.log ?? ((line: string) => console.log(line));
  const appDir = options.appDir;

  // 1. Break: the retired inline sheet string, reachable from a route.
  await breakAppWithRefusedStyleSource(appDir);
  log(`[agent-round] broke the app with a refused style source (${AGENT_PROBE_COMPONENT})`);

  // 2. Diagnose: the packed CLI's own machine-readable exit.
  await clearDiagnosticsFile(appDir);
  const broken = await options.run(
    'npm',
    ['exec', 'oe', '--', 'build', `--diagnostics-file=${AGENT_DIAGNOSTICS_FILE}`],
    'agent-round broken build',
  );
  if (broken.success) {
    throw new AgentRoundError(
      `the deliberately broken app built green — no failure to qualify.\n${broken.output}`,
    );
  }
  const report = await readBuildDiagnosticsReport(appDir, broken.output);
  const failure = qualifyBrokenBuildFailure(report);
  log(
    `[agent-round] the failure surfaced through #1612: ${failure.diagnostic.code} ` +
      `(${failure.diagnostic.phase}, ${failure.diagnostic.severity})`,
  );

  // 3. Derive the fix from public artifacts alone.
  const plan = deriveStyleFixPlan(failure.diagnostic);
  log(`[agent-round] fix hint read from the diagnostic: ${firstLine(failure.fixHint)}`);

  const origin = options.docsOrigin ?? DEFAULT_DOCS_ORIGIN;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  let docs: AgentRoundTranscript['docs'];
  try {
    const resolved = await resolveFailureDocsPage({
      code: failure.diagnostic.code,
      origin,
      fetchImpl,
    });
    docs = {
      status: 'resolved',
      url: resolved.anchorUrl,
      detail: `HTTP ${resolved.status}, the code's entry is on the page`,
    };
    log(`[agent-round] docs page resolved: ${resolved.anchorUrl}`);
  } catch (cause) {
    if (cause instanceof DocsUnreachableError && options.docsWhenUnreachable === 'skip') {
      docs = { status: 'skipped', detail: cause.message };
      log(`[agent-round] SKIP — ${cause.message} (docsWhenUnreachable=skip)`);
    } else {
      throw cause;
    }
  }

  // 4. Repair, re-build, and prove the stylesheet survived the round trip.
  await applyDocumentedFix(appDir, plan);
  await clearDiagnosticsFile(appDir);
  const repaired = await options.run(
    'npm',
    ['exec', 'oe', '--', 'build', `--diagnostics-file=${AGENT_DIAGNOSTICS_FILE}`],
    'agent-round repaired build',
  );
  if (!repaired.success) {
    throw new AgentRoundError(
      `the repaired app still fails to build:\n${repaired.output}\n` +
        (existsSync(join(appDir, AGENT_DIAGNOSTICS_FILE))
          ? `diagnostics: ${await readFile(join(appDir, AGENT_DIAGNOSTICS_FILE), 'utf8')}`
          : 'no diagnostics document was written'),
    );
  }
  // A green exit must be a CLEAN exit: a surviving report is read and must not
  // still carry the failure class.
  if (existsSync(join(appDir, AGENT_DIAGNOSTICS_FILE))) {
    const repairedReport = await readBuildDiagnosticsReport(appDir, repaired.output);
    const survivor = repairedReport.diagnostics.find(
      (candidate) => candidate.code === AGENT_ROUND_CODE,
    );
    if (survivor !== undefined) {
      throw new AgentRoundError(
        `the repaired build exited green but still reported ${AGENT_ROUND_CODE}: ${survivor.message}`,
      );
    }
  }
  const deliveredRule = await assertRepairedOutput(appDir);
  log(`[agent-round] repaired build clean; the authored rule reached ${deliveredRule}`);

  return {
    failureCode: failure.diagnostic.code,
    failureMessage: failure.diagnostic.message,
    fixHint: failure.fixHint,
    docs,
    brokenBuildFailed: true,
    fixedBuildClean: true,
    deliveredRule,
  };
}

function firstLine(text: string): string {
  return text.split('\n')[0] ?? text;
}
