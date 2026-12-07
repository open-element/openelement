/**
 * REL-03 — raw measurement package: verification before approval.
 *
 * The alpha15 A/B + JFB raw package exists as one archive
 * (`alpha15-ab-jfb-evidence.tar.zst`). Reviews must be able to obtain and
 * independently verify those bytes *before* the GitHub Release exists; this
 * script is the verifier half of that contract. It takes the archive from a
 * local path or a URL, then checks, without trusting the summary:
 *
 *   1. the archive's sha256 against the digest pinned in the tracked README
 *      (or an explicit `--sha256`), and its byte size against the README;
 *   2. every member hash in the archive's own `SHA256SUMS` against the
 *      extracted bytes (503 entries), and the member count (524);
 *   3. the tracked A/B reproducers against the raw tables: 86 assertions and
 *      22 assertions, 0 failed;
 *   4. the JFB numbers recomputed from the raw per-invocation JSON with the
 *      archived `aggregate.py` rules (per-benchmark medians, IQRs,
 *      geometric means, B/A ratios, the CPU geometric means, the threshold
 *      verdict), compared with `jfb/metrics.json` *and* with the ratios
 *      printed in the JFB document — a documented number that does not match
 *      the recomputation is a failure, never a warning.
 *
 * A missing archive or a failed fetch is an explicit failure with the fetch
 * path, never a silent pass. Nothing is written outside the scratch work
 * directory.
 *
 * The archive is untrusted input: the fetch is size-capped (the declared
 * Content-Length *and* the streamed bytes), and every member is inspected
 * through the tar listing before extraction. Absolute paths, `..` escapes,
 * symlinks, hardlinks and device/fifo members are refused, and the member
 * count, per-member size and expanded total are bounded (see
 * `EVIDENCE_LIMITS`). Any of those is a failure with the offending member
 * named — never a warning, never a partial pass.
 */

import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import process from 'node:process';
import type {
  Check,
  EvidenceLimits,
  FetchLike,
  Runner,
  VerifyReport,
} from './verify-evidence-archive-members.ts';
import type { Describe, JfbRawResult } from './verify-evidence-archive-measurements.ts';
import { sha256FileHex as sha256File } from '../lib/deterministic-tar.ts';
import {
  EVIDENCE_LIMITS,
  defaultRunner,
  downloadArchive,
  manifestEntryPath,
  readArchiveMembers,
  validateArchiveMembers,
} from './verify-evidence-archive-members.ts';
import {
  ALPHA15_EVIDENCE_COMMIT,
  ALPHA15_EVIDENCE_DIR,
  closeEnough,
  parseArchiveClaims,
  parseJfbDocRatios,
  parseSha256Manifest,
  readGit,
  recomputeJfb,
} from './verify-evidence-archive-measurements.ts';

export interface VerifyOptions {
  /** Local archive path; ignored when `url` is set. */
  archivePath: string | null;
  /** Fetch URL used when no usable local archive is given. */
  url: string | null;
  /** Expected digest; when null the tracked README's digest is used. */
  expectedSha256: string | null;
  readmePath: string;
  reproducerDir: string;
  abEvaluationPath: string;
  jfbEvaluationPath: string;
  workDir: string | null;
  keepWorkDir: boolean;
  runner?: Runner;
  /** Injectable fetch for the `url` path; defaults to the platform `fetch`. */
  fetch?: FetchLike;
  /** Override the admission caps (tests exercise them against small fixtures). */
  limits?: Partial<EvidenceLimits>;
}

/** Run the full verification and return the machine-readable report. */
export async function verifyEvidenceArchive(options: VerifyOptions): Promise<VerifyReport> {
  const run = options.runner ?? defaultRunner;
  const checks: Check[] = [];
  const failures: string[] = [];
  const check = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
    if (!ok) failures.push(`${name}: ${detail}`);
  };

  const readme = await readFile(options.readmePath, 'utf8');
  const claims = parseArchiveClaims(readme);
  check(
    'README digest is present',
    claims.sha256 !== null,
    claims.sha256 ?? 'no sha256 in the tracked README — the fetch path is not anchored',
  );
  check(
    'README pins the member/entry counts',
    claims.members !== null && claims.manifestEntries !== null,
    `members=${claims.members} entries=${claims.manifestEntries}`,
  );

  const workRoot = options.workDir ?? (await mkdtemp(join(tmpdir(), 'oe-evidence-verify-')));
  await mkdir(workRoot, { recursive: true });
  const limits: EvidenceLimits = { ...EVIDENCE_LIMITS, ...options.limits };
  let archivePath = options.archivePath ? resolve(options.archivePath) : null;
  try {
    if (
      !archivePath ||
      !(await stat(archivePath).then(
        () => true,
        () => false,
      ))
    ) {
      if (!options.url) {
        throw new Error(
          'no archive at ' +
            (archivePath ?? '(none)') +
            ' and no --url; obtain it through the documented fetch path before verification',
        );
      }
      const target = join(workRoot, basename(new URL(options.url).pathname) || 'evidence.tar.zst');
      await downloadArchive(options.url, target, limits, options.fetch ?? fetch);
      archivePath = target;
    }
    const archiveBytes = (await stat(archivePath)).size;
    if (archiveBytes > limits.maxDownloadBytes) {
      throw new Error(
        `archive is ${archiveBytes} bytes; the accepted maximum is ${limits.maxDownloadBytes}`,
      );
    }
    const digest = await sha256File(archivePath);
    const expected = options.expectedSha256 ?? claims.sha256;
    check(
      'archive sha256 matches the pinned digest',
      expected !== null && digest === expected,
      `actual=${digest} expected=${expected ?? '(unpinned)'}`,
    );
    check(
      'archive bytes match the README',
      claims.bytes === null || claims.bytes === archiveBytes,
      `actual=${archiveBytes} readme=${claims.bytes ?? '(unpinned)'}`,
    );

    // Admission: inspect every member before any byte is unpacked. An unsafe
    // or oversized member list aborts the run (no extraction, no verdict).
    const members = await readArchiveMembers(archivePath, run);
    const admitted = validateArchiveMembers(members, limits);
    check(
      'archive members are admitted before extraction',
      admitted.members.length > 0,
      `${admitted.members.length} member(s), ${admitted.expandedBytes} expanded bytes`,
    );
    check(
      'archive member count matches the README',
      claims.members === null || claims.members === members.length,
      `actual=${members.length} readme=${claims.members ?? '(unpinned)'}`,
    );

    const unpacked = join(workRoot, 'unpacked');
    await rm(unpacked, { recursive: true, force: true });
    await mkdir(unpacked, { recursive: true });
    const extract = await run('tar', ['-xf', archivePath, '-C', unpacked]);
    if (extract.code !== 0) throw new Error(`tar -xf failed: ${extract.stderr.trim()}`);

    const manifestPath = join(unpacked, 'SHA256SUMS');
    const manifest = parseSha256Manifest(await readFile(manifestPath, 'utf8'));
    check(
      'SHA256SUMS entry count matches the README',
      claims.manifestEntries === null || claims.manifestEntries === manifest.length,
      `actual=${manifest.length} readme=${claims.manifestEntries ?? '(unpinned)'}`,
    );
    let hashed = 0;
    const badHashes: string[] = [];
    for (const entry of manifest) {
      const filePath = manifestEntryPath(unpacked, entry.path);
      const actual = await sha256File(filePath).catch(() => null);
      if (actual === null) {
        badHashes.push(`${entry.path}: missing`);
        continue;
      }
      if (actual !== entry.hash) badHashes.push(`${entry.path}: ${actual}`);
      else hashed += 1;
    }
    check(
      'every manifest member hash matches',
      badHashes.length === 0,
      `${hashed}/${manifest.length} verified` +
        `${badHashes.length > 0 ? '; first failures: ' + badHashes.slice(0, 5).join(', ') : ''}`,
    );

    const abReport = options.abEvaluationPath;
    const reportRun = await run(
      process.execPath,
      [join(options.reproducerDir, 'report-repro-final.js'), abReport],
      { cwd: options.reproducerDir, env: { ...process.env, AB_OUT: join(unpacked, 'ab-d9') } },
    );
    const reportLine =
      reportRun.stdout.split('\n').find((line) => line.includes('assertions')) ??
      reportRun.stdout.trim();
    check(
      'A/B table reproducer: 86 assertions, 0 failed',
      reportRun.code === 0 && /86 assertions, 0 failed/.test(reportRun.stdout),
      reportLine || reportRun.stderr.trim(),
    );

    const threeArmRun = await run(
      process.execPath,
      [join(options.reproducerDir, 'three-arm-repro.js'), abReport],
      {
        cwd: options.reproducerDir,
        env: {
          ...process.env,
          OE_AB_3ARM: join(unpacked, 'ab-3arm'),
          OE_AB_FINAL: join(unpacked, 'ab-d9'),
        },
      },
    );
    const threeArmLine =
      threeArmRun.stdout.split('\n').find((line) => line.includes('assertions')) ??
      threeArmRun.stdout.trim();
    check(
      'three-arm table reproducer: 22 assertions, 0 failed',
      threeArmRun.code === 0 && /22 assertions, 0 failed/.test(threeArmRun.stdout),
      threeArmLine || threeArmRun.stderr.trim(),
    );

    // ── JFB recomputation from the raw per-invocation JSON ─────────────────
    const jfbDir = join(unpacked, 'jfb');
    const jsonDir = join(jfbDir, 'json');
    const dirs = await import('node:fs/promises').then((fs) =>
      fs.readdir(jsonDir, { withFileTypes: true }),
    );
    const rounds: { round: number; armA: JfbRawResult[]; armB: JfbRawResult[] }[] = [];
    const loadArm = async (dir: string): Promise<JfbRawResult[]> => {
      const listing = await import('node:fs/promises').then((fs) => fs.readdir(join(jsonDir, dir)));
      const files: JfbRawResult[] = [];
      for (const file of listing) {
        if (!file.endsWith('.json')) continue;
        files.push(JSON.parse(await readFile(join(jsonDir, dir, file), 'utf8')) as JfbRawResult);
      }
      return files;
    };
    for (const entry of dirs.filter((item) => item.isDirectory())) {
      const match = /^r(\d+)-openelement-alpha14$/.exec(entry.name);
      if (!match) continue;
      const round = Number(match[1]);
      rounds.push({
        round,
        armA: await loadArm(entry.name),
        armB: await loadArm(`r${round}-openelement-alpha15`),
      });
    }
    check('JFB raw invocations present', rounds.length > 0, `${rounds.length} round(s)`);
    const recomputed = recomputeJfb(rounds);
    const metrics = JSON.parse(await readFile(join(jfbDir, 'metrics.json'), 'utf8')) as {
      summary: Record<
        string,
        { A: Describe; B: Describe; ratio_median: number; ratio_geomean: number }
      >;
      cpu_geomean_ratios: Record<string, number>;
      threshold_flags: string[];
    };
    const metricMismatches: string[] = [];
    for (const [name, entry] of Object.entries(metrics.summary)) {
      const mine = recomputed.summary[name];
      if (!mine) {
        metricMismatches.push(`${name}: not recomputed`);
        continue;
      }
      for (const stat of ['median', 'q1', 'q3', 'iqr', 'geomean', 'min', 'max'] as const) {
        if (!closeEnough(mine.A[stat], entry.A[stat])) {
          metricMismatches.push(`${name}: A.${stat} ${mine.A[stat]} != ${entry.A[stat]}`);
        }
        if (!closeEnough(mine.B[stat], entry.B[stat])) {
          metricMismatches.push(`${name}: B.${stat} ${mine.B[stat]} != ${entry.B[stat]}`);
        }
      }
      if (!closeEnough(mine.ratioMedian, entry.ratio_median, 1e-6)) {
        metricMismatches.push(`${name}: ratio_median mismatch`);
      }
      if (!closeEnough(mine.ratioGeomean, entry.ratio_geomean, 1e-6)) {
        metricMismatches.push(`${name}: ratio_geomean mismatch`);
      }
    }
    check(
      'jfb/metrics.json agrees with the raw recomputation',
      metricMismatches.length === 0,
      metricMismatches.length === 0
        ? `${Object.keys(metrics.summary).length} benchmark/channel rows recomputed`
        : metricMismatches.slice(0, 5).join('; '),
    );
    const ratioMismatches: string[] = [];
    for (const [name, value] of Object.entries(metrics.cpu_geomean_ratios)) {
      const mine = recomputed.cpuGeomeanRatios[name];
      if (mine === undefined || !closeEnough(mine, value, 1e-6)) {
        ratioMismatches.push(`${name}: ${mine} != ${value}`);
      }
    }
    check(
      'CPU geometric-mean ratios agree with the raw recomputation',
      ratioMismatches.length === 0,
      ratioMismatches.length === 0
        ? Object.entries(recomputed.cpuGeomeanRatios)
            .map(([name, value]) => `${name}=${value.toFixed(4)}`)
            .join(', ')
        : ratioMismatches.join('; '),
    );
    check(
      'threshold verdict agrees (no flag recomputed that metrics.json does not carry)',
      JSON.stringify([...recomputed.thresholdFlags].sort()) ===
        JSON.stringify([...metrics.threshold_flags].sort()),
      `recomputed=${recomputed.thresholdFlags.length} metrics=${metrics.threshold_flags.length}`,
    );

    // ── Document claims against the raw recomputation ──────────────────────
    const jfbDoc = await readFile(options.jfbEvaluationPath, 'utf8');
    const documented = parseJfbDocRatios(jfbDoc);
    const documentMismatches: string[] = [];
    for (const [name, value] of Object.entries(documented)) {
      const mine =
        name === '41_size-uncompressed' ||
        name === '42_size-compressed' ||
        name === '43_first-paint'
          ? recomputed.summary[`${name}:DEFAULT`]?.ratioMedian
          : recomputed.cpuGeomeanRatios[name];
      // The document prints four decimals; a mismatch beyond half of the last
      // printed digit plus rounding slack is a real document↔artifact gap.
      if (mine === undefined || Math.abs(mine - value) > 1.5e-4) {
        documentMismatches.push(`${name}: doc=${value} recomputed=${mine}`);
      }
    }
    check(
      'JFB document ratios match the raw recomputation',
      documentMismatches.length === 0 && Object.keys(documented).length >= 6,
      documentMismatches.length === 0
        ? `${Object.keys(documented).length} documented ratio(s) recomputed`
        : documentMismatches.join('; '),
    );

    return {
      archive: archivePath,
      sha256: digest,
      bytes: archiveBytes,
      members: members.length,
      manifestEntries: manifest.length,
      checks,
      failures,
      summary: recomputed,
    };
  } finally {
    if (!options.keepWorkDir && options.workDir === null) {
      await rm(workRoot, { recursive: true, force: true });
    }
  }
}

const USAGE = `usage: node tools/release/verify-evidence-archive.ts [--archive <path> | --url <https://...>]
       [--sha256 <hex>] [--workdir <dir>] [--keep] [--json] [--report <file>]

Verifies the alpha15 raw measurement package before approval: pinned sha256 and
byte size, 503 member hashes, the 86/22 assertion reproducers, and the JFB
numbers recomputed from the raw per-invocation JSON against both
jfb/metrics.json and the JFB document. Exits 1 on any failed check, on a
missing archive, or on a failed fetch — never a silent pass.

The original reports and reproducers come from the fixed Git commit
${ALPHA15_EVIDENCE_COMMIT}. A shallow clone must fetch that history first.

The archive is untrusted input: the transfer is capped (declared
Content-Length and streamed bytes) and every member is admitted before
extraction — absolute paths, ".." escapes, symlinks, hardlinks and device
members are refused, as are member counts, per-member sizes and expanded
totals above EVIDENCE_LIMITS. Any violation aborts the run with the offending
member named (exit 2).`;

interface CliOptions {
  archive: string | null;
  url: string | null;
  sha256: string | null;
  workdir: string | null;
  keep: boolean;
  json: boolean;
  report: string | null;
  help: boolean;
}

export function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {
    archive: null,
    url: null,
    sha256: null,
    workdir: null,
    keep: false,
    json: false,
    report: null,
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
      case '--archive':
        options.archive = value();
        break;
      case '--url':
        options.url = value();
        break;
      case '--sha256':
        options.sha256 = value();
        break;
      case '--workdir':
        options.workdir = value();
        break;
      case '--keep':
        options.keep = true;
        break;
      case '--json':
        options.json = true;
        break;
      case '--report':
        options.report = value();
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

function renderReport(report: VerifyReport): string {
  const lines: string[] = [];
  lines.push(`Evidence archive verification`);
  lines.push(`  archive:  ${report.archive}`);
  lines.push(`  sha256:   ${report.sha256}`);
  lines.push(`  bytes:    ${report.bytes}`);
  lines.push(`  members:  ${report.members} (${report.manifestEntries} hashed entries)`);
  lines.push('');
  for (const item of report.checks) {
    lines.push(`  ${item.ok ? 'PASS' : 'FAIL'}  ${item.name} — ${item.detail}`);
  }
  lines.push('');
  if (report.summary) {
    for (const [name, value] of Object.entries(report.summary.cpuGeomeanRatios)) {
      lines.push(`  cpu ${name}: ${value.toFixed(4)}`);
    }
  }
  lines.push(
    report.failures.length === 0
      ? `VERDICT: verified — the raw package matches every pinned digest, hash, assertion and documented number.`
      : `VERDICT: FAILED — ${report.failures.length} check(s) failed; do not cite these bytes as verified.`,
  );
  return `${lines.join('\n')}\n`;
}

/** Stage only the immutable files required to recompute the historical receipt. */
export async function verifyAlpha15EvidenceArchive(
  root: string,
  options: Omit<
    VerifyOptions,
    'readmePath' | 'reproducerDir' | 'abEvaluationPath' | 'jfbEvaluationPath'
  >,
): Promise<VerifyReport> {
  const source = await mkdtemp(join(tmpdir(), 'oe-alpha15-evidence-source-'));
  async function stage(path: string): Promise<string> {
    const target = join(source, basename(path));
    const { stdout } = await readGit(
      'git',
      ['--no-replace-objects', 'show', `${ALPHA15_EVIDENCE_COMMIT}:${path}`],
      { cwd: root, encoding: 'buffer' },
    ).catch((error: unknown) => {
      throw new Error(
        `Cannot read ${path} at ${ALPHA15_EVIDENCE_COMMIT}. Obtain that commit in this Git checkout before verifying Alpha 15 evidence.`,
        { cause: error },
      );
    });
    await writeFile(target, stdout);
    return target;
  }

  try {
    const readmePath = await stage(`${ALPHA15_EVIDENCE_DIR}/README.md`);
    const abEvaluationPath = await stage('docs/release/alpha15-ab-evaluation.md');
    const jfbEvaluationPath = await stage('docs/release/alpha15-jfb-runtime-evaluation.md');
    await stage(`${ALPHA15_EVIDENCE_DIR}/report-repro-final.js`);
    await stage(`${ALPHA15_EVIDENCE_DIR}/three-arm-repro.js`);
    return await verifyEvidenceArchive({
      ...options,
      readmePath,
      reproducerDir: source,
      abEvaluationPath,
      jfbEvaluationPath,
    });
  } finally {
    await rm(source, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return;
  }
  const root = process.cwd();
  const report = await verifyAlpha15EvidenceArchive(root, {
    archivePath:
      options.archive ?? join(root, '.artifacts/release-evidence/alpha15-ab-jfb-evidence.tar.zst'),
    url: options.url,
    expectedSha256: options.sha256,
    workDir: options.workdir,
    keepWorkDir: options.keep || options.workdir !== null,
  });
  const rendered = renderReport(report);
  if (options.report) await writeFile(options.report, rendered, 'utf8');
  process.stdout.write(options.json ? `${JSON.stringify(report, null, 2)}\n` : rendered);
  if (report.failures.length > 0) process.exitCode = 1;
}

export { USAGE };

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(
      `verify-evidence-archive: ${error instanceof Error ? error.message : String(error)}`,
    );
    console.error(USAGE);
    process.exit(2);
  }
}
