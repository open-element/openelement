/**
 * REL-06 — one-command release preflight (dry-run by default).
 *
 * Composes, in order, everything that must hold before a tag/publish/Release:
 *
 *   1. toolchain pins (REL-04), the exact-SHA evidence binder (REL-01), and
 *      the historical archive verifier when auditing Alpha 15 (REL-03);
 *   2. the existing gate entry points, by their package.json script names (the
 *      single source of truth for commands) — check / test / verify:core /
 *      release:check / site:verify;
 *   3. the owner-gated qualification and publish dispatches, followed by npm
 *      and release read-back. Explicit Alpha 15 audits verify the local
 *      historical archive against the immutable Git record.
 *
 * Safety model: the default is a dry run that prints the plan and NEVER runs a
 * destructive action. Destructive steps (tag, publish, Release, asset upload,
 * dist-tag move) are refused in execute mode unless all of
 * `--authorize-destructive`, a matching `--confirm-sha` and the
 * `OPEN_ELEMENT_RELEASE_APPROVED=1` environment marker are present. Even
 * then the tool only prints them as authorized for the owner — it never
 * executes a publish; the Release workflow owns that through the
 * `openelement-release` environment.
 *
 * Nothing here is a hand-written table: every command is derived from pinned
 * paths, the tracked release record and the package.json scripts.
 */

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { parseEvidenceDocument, RELEASE_PACKAGES } from './evidence-bind-contract.ts';
import type { PlanInput } from './release-preflight-plan.ts';
import type { Authorization, PreflightReport } from './release-preflight-gates.ts';
import {
  assessEvidence,
  assessOwnerGates,
  defaultRunner,
  renderPreflight,
  runLocalChecks,
} from './release-preflight-gates.ts';
import {
  ALPHA15_ARCHIVE,
  ALPHA15_VERSION,
  buildReleasePlan,
  missingGateScripts,
} from './release-preflight-plan.ts';

interface CliOptions {
  sha: string | null;
  version: string | null;
  tag: string | null;
  pr: number | null;
  repository: string;
  codeqlRepository: string | null;
  releaseTag: string | null;
  archive: string | null;
  evidence: string | null;
  runLocal: boolean;
  execute: boolean;
  authorizeDestructive: boolean;
  confirmSha: string | null;
  packages: readonly string[];
  json: boolean;
  out: string | null;
  help: boolean;
}

export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    sha: null,
    version: null,
    tag: null,
    pr: null,
    repository: 'open-element/openelement',
    codeqlRepository: null,
    releaseTag: null,
    archive: null,
    evidence: null,
    runLocal: false,
    execute: false,
    authorizeDestructive: false,
    confirmSha: null,
    packages: RELEASE_PACKAGES,
    json: false,
    out: null,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    const value = (): string => {
      const next = argv[index + 1];
      if (!next) throw new Error(`${arg} needs a value`);
      index += 1;
      return next;
    };
    switch (arg) {
      case '--sha':
        options.sha = value();
        break;
      case '--version':
        options.version = value();
        break;
      case '--tag':
        options.tag = value();
        break;
      case '--pr':
        options.pr = Number(value());
        break;
      case '--repo':
        options.repository = value();
        break;
      case '--codeql-repo':
        options.codeqlRepository = value();
        break;
      case '--release-tag':
        options.releaseTag = value();
        break;
      case '--archive':
        options.archive = value();
        break;
      case '--evidence':
        options.evidence = value();
        break;
      case '--packages':
        options.packages = value()
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean);
        break;
      case '--run-local':
        options.runLocal = true;
        break;
      case '--execute':
        options.execute = true;
        break;
      case '--authorize-destructive':
        options.authorizeDestructive = true;
        break;
      case '--confirm-sha':
        options.confirmSha = value();
        break;
      case '--json':
        options.json = true;
        break;
      case '--out':
        options.out = value();
        break;
      case '--help':
        options.help = true;
        break;
      default:
        throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

const USAGE = `usage: node tools/release/release-preflight.ts [--sha <sha>] [--version <v>] [--pr <n>]
       [--repo owner/name] [--codeql-repo owner/name] [--release-tag <tag>]
       (--repo is the repository whose runs/tag/Release are read — a fork for an
        unmerged candidate; --codeql-repo is the base repository for the PR merge ref)
       [--archive <path>] [--evidence <file>] [--run-local]
       [--execute --authorize-destructive --confirm-sha <sha>] [--json] [--out <file>]

Dry-run by default: prints the ordered plan (read-only verification, gates,
owner-gated actions, read-backs) and executes nothing. --run-local runs the
toolchain pin verifier and, for --version 1.0.0-alpha.15, the historical raw
measurement verifier. Alpha 15 audit mode is read-only and requires a local
archive. Other versions must match the checkout release state. --execute refuses
every destructive action unless --authorize-destructive, --confirm-sha and
OPEN_ELEMENT_RELEASE_APPROVED=1 are all present; even then the tool only prints
the steps for the owner and never publishes anything.`;

async function gitHead(): Promise<string> {
  const result = await defaultRunner('git', ['rev-parse', 'HEAD']);
  if (result.code !== 0) throw new Error('git rev-parse HEAD failed');
  return result.stdout.trim();
}

async function resolveVersion(root: string): Promise<string> {
  const raw = await readFile(join(root, 'docs/release/release-state.json'), 'utf8');
  const parsed = JSON.parse(raw) as { sourceVersion?: string };
  if (!parsed.sourceVersion) throw new Error('release-state.json carries no sourceVersion');
  return parsed.sourceVersion;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const root = process.cwd();
  const sha = options.sha ?? (await gitHead());
  const sourceVersion = await resolveVersion(root);
  const version = options.version ?? sourceVersion;
  if (options.version === ALPHA15_VERSION) {
    if (options.execute) throw new Error('Alpha 15 audit mode is read-only');
  } else if (version !== sourceVersion || version === ALPHA15_VERSION) {
    throw new Error(`Publish planning requires the current checkout release ${sourceVersion}`);
  }
  if (options.archive !== null && version !== ALPHA15_VERSION) {
    throw new Error('--archive applies only to --version 1.0.0-alpha.15');
  }
  const tag = options.tag ?? `v${version}`;
  const codeqlRepository = options.codeqlRepository ?? options.repository;
  const releaseTag = options.releaseTag ?? `element-v${version}`;
  const packageJson = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  const missingScripts = missingGateScripts(packageJson);
  if (missingScripts.length > 0) {
    throw new Error(`package.json is missing gate script(s): ${missingScripts.join(', ')}`);
  }
  const input: PlanInput = {
    sha,
    version,
    tag,
    pullRequest: options.pr,
    repository: options.repository,
    codeqlRepository,
    releaseTag,
    archivePath: options.archive ?? ALPHA15_ARCHIVE,
    evidencePath: options.evidence ?? '',
  };
  const steps = buildReleasePlan(input);
  const localChecks = options.runLocal ? await runLocalChecks(input) : [];
  let evidence: PreflightReport['evidence'] = null;
  if (options.evidence) {
    const document = parseEvidenceDocument(await readFile(options.evidence, 'utf8'));
    evidence = assessEvidence(document, sha);
  }
  const authorization: Authorization = {
    authorized: options.authorizeDestructive,
    confirmedSha: options.confirmSha,
    approved: process.env.OPEN_ELEMENT_RELEASE_APPROVED === '1',
  };
  const { refused, authorizedForOwner } = assessOwnerGates(
    steps,
    sha,
    authorization,
    options.execute,
  );
  const report: PreflightReport = {
    sha,
    version,
    tag,
    mode: options.execute ? 'execute' : 'dry-run',
    steps,
    localChecks,
    evidence,
    ownerGateRefusals: refused,
    authorizedForOwner,
  };
  const rendered = renderPreflight(report);
  if (options.out) await writeFile(options.out, rendered, 'utf8');
  process.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : rendered);
  if (refused.length > 0) process.exitCode = 1;
  if (localChecks.some((check) => check.code !== 0)) process.exitCode = 1;
  if (evidence && !evidence.qualified) process.exitCode = 1;
}

export { USAGE };

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`release-preflight: ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exit(2);
  }
}
