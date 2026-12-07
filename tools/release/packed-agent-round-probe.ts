/**
 * The broken/fixed probe app: the authored broken component, probe route and stylesheet sources, the app-file writer, the documented-fix component source, breakAppWithRefusedStyleSource and the build-diagnostics reader.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  type ParsedDiagnosticEnvelope,
  type ParsedDiagnosticReport,
  parseDiagnosticReport,
} from '@openelement/protocol/diagnostics';
import type { StyleFixPlan } from './packed-agent-round-contract.ts';
import {
  AGENT_DIAGNOSTICS_FILE,
  AGENT_PROBE_COMPONENT,
  AGENT_PROBE_MARKER,
  AGENT_PROBE_ROUTE,
  AGENT_PROBE_TAG,
  AgentRoundError,
} from './packed-agent-round-contract.ts';

/**
 * The broken component: the sidecar's `styles` carries an inline sheet string
 * instead of the admitted array of relative `.css` specifiers. The router
 * refuses the shape when the build evaluates the module
 * (`OE_ISLAND_DESCRIPTOR_SHAPE`), so the diagnostic's own message names the
 * repair. The root is 'shadow' because the route renders this component as a
 * generated page root, and a light root emits no DSD host producer (the
 * boundary the router itself reports).
 */
const BROKEN_COMPONENT_SOURCE = `/**
 * agent-probe-card — the qualification's deliberately broken component.
 *
 * Presentation is authored as an inline sheet string inside the sidecar's
 * \`styles\`. The admitted form is an array of relative .css specifiers the
 * build resolves against this module; the router refuses the string when the
 * module is evaluated.
 */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: '${AGENT_PROBE_TAG}',
  root: 'shadow',
  styles: \`
.${AGENT_PROBE_TAG} {
  color: rgb(1, 2, 3);
}
\`,
});

export default function AgentProbeCard() {
  return <div class='${AGENT_PROBE_TAG}'>${AGENT_PROBE_MARKER}</div>;
}
`;

/** The route that renders the probe, so the compiler has to compile it. */
const PROBE_ROUTE_SOURCE = `/** The agent-workflow qualification's probe route (packed-consumer gate only). */
import { definePage } from '@openelement/router';
import AgentProbeCard from '../components/agent-probe-card.tsx';

export default definePage(AgentProbeCard, {
  head: { title: 'Agent workflow probe' },
});
`;

/** The sheet the fix writes — the same rule, now a real style source. */
export const PROBE_SHEET_SOURCE = `/* agent-probe-card — written by the documented fix (file-based styles). */
.${AGENT_PROBE_TAG} {
  color: rgb(1, 2, 3);
}
`;

/** Write one app-relative file, creating the directories it needs. */
export async function writeAppFile(
  appDir: string,
  relativePath: string,
  text: string,
): Promise<void> {
  const path = join(appDir, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/**
 * The repaired component: the admitted form the diagnostic prescribes — the
 * sheet as a real `.css` file beside the module, arrayed as a relative
 * specifier in the sidecar's `styles`. The build resolves the specifier
 * against the module and emits the sheet through the style plan; the module
 * itself imports nothing.
 */
export function fixedComponentSource(plan: StyleFixPlan): string {
  return `/**
 * agent-probe-card — repaired from the public artifacts alone: the diagnostic
 * named the form and the docs page resolved the code.
 */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: '${AGENT_PROBE_TAG}',
  root: 'shadow',
  styles: ['${plan.stylesSpecifier}'],
});

export default function AgentProbeCard() {
  return <div class='${AGENT_PROBE_TAG}'>${AGENT_PROBE_MARKER}</div>;
}
`;
}

/** Write the break into the app: the probe component and its route. */
export async function breakAppWithRefusedStyleSource(appDir: string): Promise<void> {
  await writeAppFile(appDir, AGENT_PROBE_COMPONENT, BROKEN_COMPONENT_SOURCE);
  await writeAppFile(appDir, AGENT_PROBE_ROUTE, PROBE_ROUTE_SOURCE);
}

/**
 * Read the machine-readable exit document the packed build CLI wrote.
 *
 * The envelope is read from the FILE — the documented channel — and parsed by
 * the public parser. A failed build that wrote no document is a harness
 * failure in its own right: the round can only qualify what it can read.
 */
export async function readBuildDiagnosticsReport(
  appDir: string,
  buildOutput: string,
): Promise<ParsedDiagnosticReport> {
  const path = join(appDir, AGENT_DIAGNOSTICS_FILE);
  if (!existsSync(path)) {
    throw new AgentRoundError(
      `the packed build failed but wrote no diagnostics document at ${AGENT_DIAGNOSTICS_FILE} — ` +
        `the #1612 machine-readable exit did not reach the file. Build output:\n${buildOutput}`,
    );
  }
  const text = await readFile(path, 'utf8');
  try {
    return parseDiagnosticReport(text, { openVocabulary: true });
  } catch (cause) {
    throw new AgentRoundError(
      `the diagnostics document at ${AGENT_DIAGNOSTICS_FILE} did not parse as an ` +
        `openelement.diagnostics/1 report: ${(cause as Error).message}`,
    );
  }
}

/**
 * The fix hint the environment must carry: the migration recipe, not a code
 * alone. The three shapes the refusal's own message names — the `.css` file
 * target, the `styles` array form, and the style plan that resolves and emits
 * the sheet — are exactly what an agent needs to repair the app from the
 * diagnostic alone.
 */
export function fixRecipeOf(diagnostic: ParsedDiagnosticEnvelope): string {
  const text = `${diagnostic.message}\n${diagnostic.hint ?? ''}`;
  const missing = [
    [/\.css\b/i, 'the `.css` file target'],
    [/\bstyles\b/i, 'the `styles` array'],
    [/style plan/i, 'the style plan that resolves and emits the sheet'],
  ]
    .filter(([pattern]) => !(pattern as RegExp).test(text))
    .map(([, label]) => label as string);
  if (missing.length > 0) {
    throw new AgentRoundError(
      `the diagnostic for ${diagnostic.code} does not carry a fix a reader can apply from public ` +
        `artifacts alone — missing ${missing.join(', ')}. Message: ${diagnostic.message}`,
    );
  }
  return text.trim();
}
