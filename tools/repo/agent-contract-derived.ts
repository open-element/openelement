/**
 * agent-contract-derived.ts — the agent contract's DERIVED-BLOCK layer (the
 * file-size / cohesion split of check-agent-contract.ts).
 *
 * Two things are generated here, never hand-copied (P6):
 *
 *   - the workspace inventory and the root gate compositions, rendered from the
 *     canonical discovery (`tools/repo/workspace-tasks.ts`) and the root
 *     package.json gate scripts;
 *   - the gate wiring that the contract's prose may rely on: every gate script
 *     in the task graph is read as the coordinator argv it hands `gate.ts`, and
 *     that argv is expanded through the gate-descriptors module — the SAME
 *     ordered step list `gate.ts` executes. The two gate shapes (an explicit
 *     step list and `--descriptor <name> [--phase <phase>]`) therefore read
 *     identically, and a descriptor the coordinator cannot resolve fails the
 *     contract instead of being reported as a literal `--descriptor` step.
 *
 * The block markers live here too: applyDerivedBlock/extractDerivedBlock are
 * the write and read primitives of the `derived:workspaces` / `derived:gates`
 * comments the validator byte-compares.
 */
import { parseGateStep, type GateStep } from './gate.ts';
import { resolveGateArgv } from './gate-descriptors.ts';
import type { ContractFacts } from './check-agent-contract.ts';

/** The generated-block markers. Keep `--` out of the comment text (HTML comments may not contain a double hyphen). */
export const DERIVED_BLOCKS = ['workspaces', 'gates'] as const;
export type DerivedBlockName = (typeof DERIVED_BLOCKS)[number];
const blockMarker = (name: DerivedBlockName, edge: 'start' | 'end') =>
  `<!-- derived:${name}:${edge} -->`;

/** Root scripts composed through the gate coordinator, in script order. */
export interface GateComposition {
  script: string;
  steps: string[];
}

/** One gate script's coordinator argv (everything after the gate.ts path). */
export interface GateScriptArgv {
  /** `.` for the root manifest, else the workspace directory. */
  owner: string;
  script: string;
  argv: string[];
}

/** The root scripts that run `node tools/repo/gate.ts <argv>`. */
function rootGateScripts(rootScripts: Record<string, string>): GateScriptArgv[] {
  const out: GateScriptArgv[] = [];
  for (const [script, command] of Object.entries(rootScripts)) {
    const tokens = command.split(/\s+/);
    if (tokens[0] !== 'node' || tokens[1] !== 'tools/repo/gate.ts') continue;
    out.push({ owner: '.', script, argv: tokens.slice(2) });
  }
  return out;
}

/**
 * Every gate script in the task graph — root aggregate scripts plus workspace
 * gates (`tools/repo#gate:source`, fixture gates, ...). Both shapes run through
 * the same coordinator, so both are read the same way: the argv after the
 * `gate.ts` path, which may be an explicit step list or a `--descriptor` form.
 */
export function allGateScripts(facts: ContractFacts): GateScriptArgv[] {
  const out = rootGateScripts(facts.rootScripts);
  for (const workspace of facts.workspaces) {
    for (const [script, command] of Object.entries(workspace.tasks)) {
      const tokens = command.split(/\s+/);
      if (tokens[0] !== 'node' || !tokens[1]?.endsWith('gate.ts')) continue;
      out.push({ owner: workspace.workspace, script, argv: tokens.slice(2) });
    }
  }
  return out.sort((a, b) => a.owner.localeCompare(b.owner) || a.script.localeCompare(b.script));
}

/**
 * Root gate compositions, expanded through the gate-descriptors module.
 *
 * The coordinator has two equivalent gate shapes: an explicit step list and a
 * named descriptor (`--descriptor <name>`). Reading the argv literally would
 * publish `--descriptor` as a step, so every reader resolves the expansion —
 * the SAME steps gate.ts executes — instead of re-parsing package.json.
 */
export function gateCompositions(rootScripts: Record<string, string>): GateComposition[] {
  const out: GateComposition[] = [];
  for (const { script, argv } of rootGateScripts(rootScripts)) {
    const steps = resolveGateArgv(argv);
    if (steps !== undefined && steps.length > 0) out.push({ script, steps });
  }
  return out.sort((a, b) => a.script.localeCompare(b.script));
}

/** A gate composition plus the manifest that declares it (root or workspace). */
export interface NamedGateComposition extends GateComposition {
  owner: string;
}

/**
 * Every gate composition in the task graph, not only the root aggregate
 * scripts: workspace gates (`tools/repo#gate:source`, fixture gates, ...) run
 * through the same coordinator and use the same internal `pkg#task` step
 * notation. A step with no `#` is a ROOT script because gate.ts always
 * dispatches bare steps against the root package, even from a workspace task.
 */
export function allGateCompositions(facts: ContractFacts): NamedGateComposition[] {
  const out: NamedGateComposition[] = [];
  for (const { owner, script, argv } of allGateScripts(facts)) {
    const steps = resolveGateArgv(argv);
    if (steps !== undefined && steps.length > 0) out.push({ owner, script, steps });
  }
  return out;
}

/**
 * Validate the INTERNAL gate form. `@pkg#task` is legal only as a gate.ts
 * step, where gate.ts parses it and rewrites it to the fail-closed
 * `vp run --no-cache --fail-if-no-match --filter pkg task` argv. This check
 * keeps that notation honest: the package must be an exact workspace name and
 * the task must exist, so a stale step fails the contract instead of relying
 * on the gate's runtime dispatch to discover it.
 *
 * Descriptor-form gates are validated through their expansion: a descriptor or
 * phase name the coordinator cannot resolve fails closed here too, so the
 * contract cannot vouch for a gate that would exit 2 at run time.
 */
export function validateGateSteps(facts: ContractFacts): string[] {
  const failures: string[] = [];
  for (const { owner, script, argv } of allGateScripts(facts)) {
    const steps = resolveGateArgv(argv);
    if (steps === undefined) {
      failures.push(
        `agent-contract: gate '${script}' (${owner}) names no registered gate descriptor or ` +
          `phase (gate.ts exits 2 for 'gate.ts ${argv.join(' ')}')`,
      );
      continue;
    }
    for (const step of steps) {
      let parsed: GateStep;
      try {
        parsed = parseGateStep(step);
      } catch (error) {
        failures.push(
          `agent-contract: gate '${script}' (${owner}) has an invalid step '${step}': ${(error as Error).message}`,
        );
        continue;
      }
      if (parsed.pkg === null) {
        if (!(parsed.task in facts.rootScripts)) {
          failures.push(
            `agent-contract: gate '${script}' (${owner}) step '${step}' names no root script`,
          );
        }
        continue;
      }
      const workspace = facts.workspaces.find((candidate) => candidate.name === parsed.pkg);
      if (!workspace) {
        failures.push(
          `agent-contract: gate '${script}' (${owner}) step '${step}' names no workspace package '${parsed.pkg}'`,
        );
      } else if (!(parsed.task in workspace.tasks)) {
        failures.push(
          `agent-contract: gate '${script}' (${owner}) step '${step}' names no task '${parsed.task}' in ${parsed.pkg}`,
        );
      }
    }
  }
  return failures;
}

export function renderWorkspacesBlock(facts: ContractFacts): string {
  const rows = facts.workspaces
    .filter((ws) => ws.name !== undefined)
    .sort((a, b) => a.name!.localeCompare(b.name!))
    .map((ws) => `| \`${ws.name}\` | \`${ws.workspace}\` |`);
  return ['| Package name | Workspace directory |', '| --- | --- |', ...rows].join('\n');
}

export function renderGatesBlock(facts: ContractFacts): string {
  const compositions = gateCompositions(facts.rootScripts);
  const rows = compositions.map(
    ({ script, steps }) =>
      `| \`vp run ${script}\` | ${steps.map((step) => `\`${step}\``).join(' → ')} |`,
  );
  return [
    '| Gate | Steps, in order (the first failure stops the gate) |',
    '| --- | --- |',
    ...rows,
  ].join('\n');
}

/** Replace (or insert) one derived block's body in the markdown text. */
export function applyDerivedBlock(markdown: string, name: DerivedBlockName, body: string): string {
  const start = blockMarker(name, 'start');
  const end = blockMarker(name, 'end');
  const startIndex = markdown.indexOf(start);
  const endIndex = markdown.indexOf(end);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    return `${markdown.trimEnd()}\n\n${start}\n${body}\n${end}\n`;
  }
  return `${markdown.slice(0, startIndex + start.length)}\n${body}\n${markdown.slice(endIndex)}`;
}

/** Read one derived block's current body (the validator's byte-compare input). */
export function extractDerivedBlock(
  markdown: string,
  name: DerivedBlockName,
): { body: string; present: boolean } {
  const start = blockMarker(name, 'start');
  const end = blockMarker(name, 'end');
  const startIndex = markdown.indexOf(start);
  const endIndex = markdown.indexOf(end);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    return { body: '', present: false };
  }
  const body = markdown
    .slice(startIndex + start.length, endIndex)
    .replace(/^\n/, '')
    .replace(/\n$/, '');
  return { body, present: true };
}
