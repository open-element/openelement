// The doc-claims gate is split into cohesive modules (ADR-0189): `doc-claims-policy.ts` owns the
// declared policy data (narrative classes, allowlist, compat bans), `doc-claims-authorities.ts`
// reads the tree authorities, `doc-claims-text.ts` and `doc-claims-structure.ts` own the claim
// rules; this entry keeps the CLI, the coverage/report shape and the exported check surface.
/**
 * doc-claims: every machine-checkable factual claim in the covered docs must
 * agree with the source that owns the fact.
 *
 * WHY this exists. The docs carry numbers, commands, subpaths, versions and
 * gate counts that are derived from code. Those derived copies drift silently:
 * a task is renamed, a subpath is retired, a step joins a gate, a package
 * reference moves — and the prose keeps asserting the old world until a reader
 * trips over it. This gate reads the prose and the authorities in one pass, so
 * a change to the fact fails the change that made it, at the moment it lands.
 *
 * THE BOUNDARY (honest by construction). This checker only owns claims that a
 * machine can decide:
 *
 *   1. version literals      -> release-state + package manifests + dep pins
 *   2. install commands      -> packages/create/src/install-command.ts
 *   3. CLI / task commands   -> the workspace's own package.json scripts
 *   4. package subpaths      -> the packages' own `exports` maps
 *   5. gate step counts      -> tools/repo|release package.json gate definitions
 *   6. CI job names/counts   -> .github/workflows/*.yml
 *   7. ADR references        -> docs/adr/ADR-*.md + docs/legacy/adr/ADR-*.md
 *   8. repo path references  -> the tree itself
 *   9. bilingual parity      -> the content tree's own file pairs
 *  10. description budget    -> POLICY (a declared bound, not a fact): the
 *      frontmatter `lede` is the meta description, and search snippets are
 *      budgeted at 160 characters.
 *  11. policy ban phrases    -> POLICY: literal wording a retired decision
 *      forbids (P-1/P-5 promise no class API compatibility). These are exact
 *      tokens, not narrative judgements; ADR history is outside the corpus.
 *
 * Everything else is narrative — comparisons, design rationale, cost stories,
 * benchmark prose, "why" sentences. Narrative is NOT checked here and the
 * `--report` mode lists the classes it excludes, so the gate's coverage cannot
 * be mistaken for "all prose is verified".
 *
 * ALLOWLIST. Every entry needs a reason a reviewer can judge; an entry whose
 * reason is empty or too short fails the check itself. An allowlist entry is a
 * debt note, not a mute button: it names the claim class, the exact value and
 * why the authority cannot express it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import {
  coveredFiles,
  measuredPages,
  readAuthorities,
  repoRoot,
} from './doc-claims-authorities.ts';
import { ALLOWLIST, NARRATIVE_CLASSES, validateAllowlist } from './doc-claims-policy.ts';
import type { ClaimRule } from './doc-claims-policy.ts';
import { checkDocClaims } from './doc-claims-structure.ts';

async function main(): Promise<void> {
  const reportMode = process.argv.includes('--report');
  const allowProblems = validateAllowlist();
  if (allowProblems.length > 0) {
    console.error('doc-claims: the allowlist itself is invalid:');
    for (const problem of allowProblems) console.error(`- ${problem}`);
    process.exit(1);
  }

  const files = new Map<string, string>();
  for (const file of coveredFiles(repoRoot)) {
    files.set(file, readFileSync(join(repoRoot, file), 'utf8'));
  }
  const authorities = readAuthorities(repoRoot);
  const { buildInstallCommand } = await import('./generate-install-command.ts');
  const { commandShape } = await import('./lib/install-command-shape.ts');
  const install = await buildInstallCommand();
  const findings = checkDocClaims({
    root: repoRoot,
    files,
    authorities,
    canonical: { command: install.command, shape: commandShape },
    measuredPages: measuredPages(repoRoot),
  });

  const counts = new Map<ClaimRule, number>();
  for (const finding of findings) counts.set(finding.rule, (counts.get(finding.rule) ?? 0) + 1);

  if (reportMode) {
    console.log(`doc-claims inventory: ${files.size} covered files`);
    console.log(
      `authorities: ${authorities.versions.size} known versions, ${authorities.exportsByPackage.size} package export maps, ` +
        `${authorities.gateSteps.size} gate definitions, ${authorities.ciJobs.size} CI jobs, ${authorities.adrIds.size} ADRs`,
    );
    console.log(`claims failing: ${findings.length}`);
    for (const [rule, count] of [...counts].sort()) console.log(`  ${rule}: ${count}`);
    console.log('narrative classes excluded from machine checking:');
    for (const narrative of NARRATIVE_CLASSES)
      console.log(`  - ${narrative.name}: ${narrative.why}`);
    console.log(`allowlist entries (each with a reason): ${ALLOWLIST.length}`);
    if (findings.length === 0) return;
  }

  if (findings.length > 0) {
    console.error('doc-claims check failed (a documented fact disagrees with its authority):');
    for (const finding of findings) {
      console.error(`- ${finding.file}:${finding.line} [${finding.rule}] ${finding.message}`);
    }
    process.exit(1);
  }
  console.log(
    `doc-claims check passed (${files.size} files, ${authorities.versions.size} known versions, ` +
      `${authorities.gateSteps.size} gates, ${authorities.ciJobs.size} CI jobs).`,
  );
}

if (import.meta.main) await main();

export {
  ALLOWLIST,
  BANNED_COMPAT_PHRASES,
  NARRATIVE_CLASSES,
  validateAllowlist,
} from './doc-claims-policy.ts';
export type { AllowEntry, ClaimRule } from './doc-claims-policy.ts';
export {
  CI_STEP_EVIDENCE,
  allWorkflowJobs,
  ciJobInstances,
  coveredFiles,
  gateDefinitions,
  measuredPages,
  readAuthorities,
  requiredCiJobs,
  routerSubcommands,
  workflowJobInstances,
  workspaceManifests,
} from './doc-claims-authorities.ts';
export type { Authorities, CiStepEvidence } from './doc-claims-authorities.ts';
export {
  ENGINE_EVIDENCE_FILES,
  checkCommands,
  checkInstallCommands,
  checkSubpaths,
  checkVersions,
  codeSpans,
  engineVersionContext,
  isEngineEvidenceFile,
} from './doc-claims-text.ts';
export type { Finding } from './doc-claims-text.ts';
export {
  checkAdrReferences,
  checkCiClaims,
  checkCompatPromises,
  checkDocClaims,
  checkGateCounts,
  checkLedeBudget,
  checkMeasuredCoverage,
  checkPackageCounts,
  checkParity,
  checkPathReferences,
  countValue,
} from './doc-claims-structure.ts';
export type { CheckInput } from './doc-claims-structure.ts';
