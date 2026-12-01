/**
 * REL-01 — exact-SHA release evidence binder.
 *
 * Produces the qualification block of a PR / release checklist from the
 * authoritative sources instead of a hand-written table:
 *
 *   - every AutoFlow CI run returned for the candidate \`head_sha\`, with its
 *     attempt, conclusion, event/branch and timestamps — a run whose conclusion
 *     is not \`success\` can be *recorded* but is never selected as qualification;
 *   - the exact Full qualification job instances, including the SHA guard and
 *     every matrix leg, and the same-SHA main push jobs for release evidence;
 *   - the run's artifacts (id, name, bytes, expired) and the listing total;
 *   - the authoritative CodeQL alert list for the PR merge ref
 *     (\`refs/pull/<n>/merge\`) or \`refs/heads/main\` — state, severity, rule,
 *     timestamps per alert, never a check-run summary;
 *   - npm dist-tags for the six published packages (read-only \`npm view\`);
 *   - Git tag and GitHub Release existence for the candidate version.
 *
 * Fail-closed rules (each one is a refusal in the verdict, and a non-zero exit):
 *   - a run bound to a different \`head_sha\` than the candidate;
 *   - no Full qualification, or no successful same-SHA main push in release mode;
 *   - a missing, duplicated, or unexpected job instance, an incomplete listing,
 *     or a conclusion that differs from the Full or Base contract;
 *   - a CodeQL answer for a different ref, or a non-network query failure;
 *   - a candidate tag pointing at a different SHA;
 *   - a dimension that could not be queried (network offline, missing fixture)
 *     is a loud SKIP: the run is then \`incomplete\`, never \`qualified\`.
 *
 * Offline / CI-safe use: pass \`--fixtures <file>\` to evaluate a recorded set of
 * API answers (the same evaluation code — no network), or \`--check <file>\` to
 * re-evaluate a previously written evidence document. CI uses the default
 * \`gh\` CLI path; the tests use fixtures.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import process from 'node:process';
import type {
  EvidenceDocument,
  EvidenceFixtures,
  EvidenceVerdict,
} from './evidence-bind-contract.ts';
import { RELEASE_PACKAGES, parseEvidenceDocument } from './evidence-bind-contract.ts';
import { collectEvidence, evaluateDocument } from './evidence-bind-collect.ts';
import { renderChecklist, resolveCandidateVersion } from './evidence-bind-render.ts';
import { createFixtureSource, createGhSource, run } from './evidence-bind-source.ts';

interface CliOptions {
  sha: string | null;
  repository: string | null;
  codeqlRepository: string | null;
  requireMainPush: boolean;
  pullRequest: number | null;
  tag: string | null;
  packages: readonly string[];
  fixtures: string | null;
  check: string | null;
  json: boolean;
  out: string | null;
  help: boolean;
}

export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    sha: null,
    repository: null,
    codeqlRepository: null,
    requireMainPush: false,
    pullRequest: null,
    tag: null,
    packages: RELEASE_PACKAGES,
    fixtures: null,
    check: null,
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
      case '--repo':
        options.repository = value();
        break;
      case '--codeql-repo':
        options.codeqlRepository = value();
        break;
      case '--require-main-push':
        options.requireMainPush = true;
        break;
      case '--pr':
        options.pullRequest = Number(value());
        break;
      case '--tag':
        options.tag = value();
        break;
      case '--packages':
        options.packages = value()
          .split(',')
          .map((entry) => entry.trim())
          .filter(Boolean);
        break;
      case '--fixtures':
        options.fixtures = value();
        break;
      case '--check':
        options.check = value();
        break;
      case '--out':
        options.out = value();
        break;
      case '--json':
        options.json = true;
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

const USAGE = `usage: node tools/release/evidence-bind.ts --sha <sha> [--pr <n>] [--repo owner/name]
       [--codeql-repo owner/name] [--tag v<version>] [--require-main-push]
       [--fixtures <file> | --check <file>] [--json] [--out <file>]

Collects the exact-SHA release evidence (CI runs/job instances/artifacts, CodeQL
alerts for the merge ref, npm dist-tags, tag/Release presence) and prints the
PR/release checklist snippet. Refuses (exit 1) on a SHA mismatch, a cancelled or
failed run cited as qualification, a missing/non-success required job instance, or
an unqueried dimension. Full qualification requires every job instance, including
sha-guard, to succeed. --require-main-push demands a same-SHA Full dispatch and a
successful Base or Full main push, or a historical Full main push. --fixtures
evaluates recorded API answers offline; --check re-evaluates an evidence document
written by a previous run. --out writes the same format as stdout (Markdown or
--json). --repo is the repository whose runs/tag/Release are
read (a fork for an unmerged candidate); --codeql-repo is the repository whose
PR merge ref carries the alerts (the base repository).`;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();

  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }

  if (options.check) {
    const document = parseEvidenceDocument(await readFile(options.check, 'utf8'));
    const verdict = evaluateDocument(
      document,
      options.sha,
      options.requireMainPush || document.candidate.requireMainPush,
    );
    await emitEvidence(document, verdict, options);
    return;
  }

  const sha = options.sha ?? (await gitHead());
  const repository = options.repository ?? (await defaultRepository());
  const tag = options.tag ?? `v${await resolveCandidateVersion(repoRoot)}`;
  const fixtures = options.fixtures
    ? (JSON.parse(await readFile(options.fixtures, 'utf8')) as EvidenceFixtures)
    : null;
  const source = fixtures
    ? createFixtureSource(fixtures, `fixtures ${options.fixtures}`)
    : createGhSource(repository);
  const codeqlSource =
    !fixtures && options.codeqlRepository && options.codeqlRepository !== repository
      ? createGhSource(options.codeqlRepository)
      : source;
  const { document, verdict } = await collectEvidence({
    source,
    codeqlSource,
    requireMainPush: options.requireMainPush,
    sha,
    repository,
    pullRequest: options.pullRequest,
    tag,
    packages: options.packages,
    now: new Date().toISOString(),
  });
  await emitEvidence(document, verdict, options);
}

async function emitEvidence(
  document: EvidenceDocument,
  verdict: EvidenceVerdict,
  options: Pick<CliOptions, 'json' | 'out'>,
): Promise<void> {
  const output = options.json
    ? `${JSON.stringify({ document, verdict }, null, 2)}\n`
    : renderChecklist(document, verdict);
  if (options.out) {
    await mkdir(dirname(options.out), { recursive: true });
    await writeFile(options.out, output, 'utf8');
  }
  process.stdout.write(output);
  if (!verdict.qualified) process.exitCode = 1;
}

async function gitHead(): Promise<string> {
  const result = await run('git', ['rev-parse', 'HEAD']);
  if (result.code !== 0) throw new Error(`git rev-parse HEAD failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

async function defaultRepository(): Promise<string> {
  const result = await run('gh', [
    'repo',
    'view',
    '--json',
    'nameWithOwner',
    '--jq',
    '.nameWithOwner',
  ]);
  if (result.code !== 0) throw new Error(`gh repo view failed: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

export { USAGE };

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(`evidence-bind: ${error instanceof Error ? error.message : String(error)}`);
    console.error(USAGE);
    process.exit(2);
  }
}
