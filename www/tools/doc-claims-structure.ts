/**
 * The doc-claims structure checks (ADR-0189 split of
 * www/tools/check-doc-claims.ts): gate and CI counts, ADR and path references,
 * bilingual parity, the lede budget, package counts, measured-coverage parity,
 * the compat-promise ban check and the `checkDocClaims` runner.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ALLOWLIST, BANNED_COMPAT_PHRASES, validateAllowlist } from './doc-claims-policy.ts';
import type { ClaimRule } from './doc-claims-policy.ts';
import {
  checkCommands,
  checkInstallCommands,
  checkSubpaths,
  checkVersions,
  lineOf,
  report,
} from './doc-claims-text.ts';
import type { Corpus, Finding } from './doc-claims-text.ts';
import type { Authorities, CiStepEvidence } from './doc-claims-authorities.ts';

const COUNT_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
};

/** A count word or digit at the start of a capture. */
export function countValue(text: string): number | null {
  const word = COUNT_WORDS[text.toLowerCase()];
  if (word !== undefined) return word;
  const digits = Number.parseInt(text, 10);
  return Number.isFinite(digits) ? digits : null;
}

/**
 * 5. Gate counts: a documented step count must equal the gate script's own
 * expansion, a documented "runs in CI" count must equal the step set the fast
 * CI layer actually runs, and every step with no CI path must be named as
 * local-only on the page that describes the gate.
 */
export function checkGateCounts(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  const sourceGate = '@openelement/tools-repo#gate:source';
  const steps = corpus.authorities.gateSteps.get(sourceGate) ?? [];
  const atTasks = steps.filter((step) => step.startsWith('@')).length;
  const baseLayer = steps.filter((step) => corpus.authorities.ciSteps.get(step)?.layer === 'base');

  interface Site {
    file: string;
    pattern: RegExp;
    /** One expected number per capture group, in order. */
    expected: number[];
    rule: ClaimRule;
    what: string;
  }
  const sites: Site[] = [
    {
      file: 'CONTRIBUTING.md',
      pattern:
        /`tools\/repo#gate:source` \((\w+)\s+steps: (\w+)\s+`@`-qualified tasks plus `check:dep-age`/,
      expected: [steps.length, atTasks],
      rule: 'gate-count',
      what: 'gate:source step count',
    },
    {
      file: 'CONTRIBUTING.md',
      pattern: /(\w+)\s+of those steps also\s+run in CI through the fast jobs/,
      expected: [baseLayer.length],
      rule: 'gate-count-ci',
      what: 'gate:source steps in the fast CI layer',
    },
  ];
  for (const site of sites) {
    const text = files.get(site.file);
    if (text === undefined) {
      findings.push({
        rule: site.rule,
        file: site.file,
        line: 1,
        value: site.file,
        message: `the ${site.what} claim lives in ${site.file}, which the covered corpus does not read`,
      });
      continue;
    }
    const match = site.pattern.exec(text);
    if (!match) {
      findings.push({
        rule: site.rule,
        file: site.file,
        line: 1,
        value: site.pattern.source,
        message: `the ${site.what} claim is missing; the checker cannot verify a sentence it cannot find`,
      });
      continue;
    }
    site.expected.forEach((want, index) => {
      const said = match[index + 1];
      if (said === undefined || countValue(said) === want) return;
      findings.push({
        rule: site.rule,
        file: site.file,
        line: lineOf(text, match.index),
        value: match[0]!,
        message: `says "${said}" for the ${site.what}, but the workspace says ${want}`,
      });
    });
  }
  return findings;
}

/** 6. CI job names and the qualification job/instance counts. */
export function checkCiClaims(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  const a = corpus.authorities;
  const requiredInstances = a.requiredCiJobs.reduce(
    (sum, job) => sum + (a.ciJobs.get(job) ?? 0),
    0,
  );

  interface Site {
    file: string;
    pattern: RegExp;
    /** One expected number per capture group, in order. */
    expected: number[];
    rule: ClaimRule;
    what: string;
  }
  const sites: Site[] = [
    {
      file: 'CONTRIBUTING.md',
      pattern: /every one of the (\w+) qualification job IDs \((\w+) instances\)/,
      expected: [a.requiredCiJobs.length, requiredInstances],
      rule: 'ci-job',
      what: 'release-train qualification set',
    },
  ];
  for (const site of sites) {
    const text = files.get(site.file);
    if (text === undefined) {
      findings.push({
        rule: site.rule,
        file: site.file,
        line: 1,
        value: site.file,
        message: `the ${site.what} claim lives in ${site.file}, which the covered corpus does not read`,
      });
      continue;
    }
    const match = site.pattern.exec(text);
    if (!match) {
      findings.push({
        rule: site.rule,
        file: site.file,
        line: 1,
        value: site.pattern.source,
        message: `the ${site.what} claim is missing; the checker cannot verify a sentence it cannot find`,
      });
      continue;
    }
    site.expected.forEach((want, index) => {
      const said = match[index + 1];
      if (said === undefined || countValue(said) === want) return;
      findings.push({
        rule: site.rule,
        file: site.file,
        line: lineOf(text, match.index),
        value: match[0]!,
        message: `says "${said}" for the ${site.what}, but the workflow says ${want}`,
      });
    });
  }

  // Backticked CI job names: `<name>` job(s) must name a real job.
  const jobRun = /((?:`[a-z][a-z0-9-]*`(?:,\s*(?:and\s+)?|\s+and\s+)?)+)\s*jobs?\b/g;
  for (const [file, text] of files) {
    for (const match of text.matchAll(jobRun)) {
      for (const name of match[1]!.matchAll(/`([a-z][a-z0-9-]*)`/g)) {
        const job = name[1]!;
        if (a.workflowJobs.has(job)) continue;
        report(
          findings,
          corpus,
          'ci-job',
          file,
          text,
          match.index!,
          job,
          `names the "${job}" job, which no workflow declares. Known: ${[...a.workflowJobs].sort().join(', ')}`,
        );
      }
    }
  }
  return findings;
}

/** 7. `ADR-NNNN` must name an ADR that exists. */
export function checkAdrReferences(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of files) {
    for (const match of text.matchAll(/ADR-(\d{4})/g)) {
      if (corpus.authorities.adrIds.has(match[1]!)) continue;
      report(
        findings,
        corpus,
        'adr',
        file,
        text,
        match.index!,
        `ADR-${match[1]}`,
        `references ADR-${match[1]}, which has no ADR file in docs/adr or docs/legacy/adr`,
      );
    }
  }
  return findings;
}

/** 8. Backticked repository paths must exist. */
export function checkPathReferences(
  files: Map<string, string>,
  corpus: Corpus,
  root: string,
): Finding[] {
  const findings: Finding[] = [];
  const pattern =
    /`((?:packages|tools|tests|docs|www|apps|benchmarks)\/[A-Za-z0-9._/-]+\.(?:ts|tsx|json|md|yml|yaml|css|tmpl))`/g;
  for (const [file, text] of files) {
    for (const match of text.matchAll(pattern)) {
      const path = match[1]!;
      if (existsSync(join(root, path))) continue;
      report(
        findings,
        corpus,
        'path',
        file,
        text,
        match.index!,
        path,
        `references ${path}, which does not exist in the tree`,
      );
    }
  }
  return findings;
}

/** 9. Every content file has its locale twin. */
export function checkParity(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of files) {
    if (!file.startsWith('www/content/')) continue;
    const twin = file.endsWith('.zh.md')
      ? file.replace(/\.zh\.md$/, '.md')
      : file.replace(/\.md$/, '.zh.md');
    if (files.has(twin)) continue;
    report(
      findings,
      corpus,
      'parity',
      file,
      text,
      0,
      file,
      `${file} has no ${twin} counterpart (bilingual parity)`,
    );
  }
  return findings;
}

/** 10. POLICY: the frontmatter `lede` is the meta description; budget is 160. */
export function checkLedeBudget(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of files) {
    if (!file.startsWith('www/content/')) continue;
    const frontmatter = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!frontmatter) continue;
    const lede = /^lede:\s*['"]?(.*?)['"]?\s*$/m.exec(frontmatter[1]!);
    if (!lede) continue;
    if (lede[1]!.length <= 160) continue;
    report(
      findings,
      corpus,
      'lede',
      file,
      text,
      lede.index ?? 0,
      lede[1]!,
      `lede is ${lede[1]!.length} characters; the meta-description budget is 160`,
    );
  }
  return findings;
}

/** 11. "the six packages (…)" must name exactly the published packages. */
export function checkPackageCounts(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  const pattern = /\bthe (\w+) packages \(([^)]*)\)/g;
  for (const [file, text] of files) {
    for (const match of text.matchAll(pattern)) {
      const count = countValue(match[1]!);
      const names = [...match[2]!.matchAll(/`([a-z][a-z0-9-]*)`/g)].map((m) => m[1]!);
      const published = corpus.authorities.publishedPackages;
      const unknown = names.filter(
        (name) => !published.some((pkg) => pkg === `@openelement/${name}`),
      );
      if (count === published.length && unknown.length === 0) continue;
      findings.push({
        rule: 'version',
        file,
        line: lineOf(text, match.index!),
        value: match[0]!,
        message:
          `says "${match[1]} packages" naming [${names.join(', ')}], but the release line publishes ` +
          `${published.length}: ${published.join(', ')}${unknown.length > 0 ? ` (unknown: ${unknown.join(', ')})` : ''}`,
      });
    }
  }
  return findings;
}

/**
 * 12. Measured-number coverage: the pages whose numbers check:doc-figures owns
 * must be inside this gate's corpus. The numbers themselves are NOT re-measured
 * here — one measurement authority, not two — but a measured page that drops
 * out of the prose corpus would silently stop being read by either gate.
 */
export function checkMeasuredCoverage(
  files: Map<string, string>,
  corpus: Corpus,
  measuredPages: string[],
): Finding[] {
  const findings: Finding[] = [];
  for (const page of measuredPages) {
    if (files.has(page)) continue;
    findings.push({
      rule: 'measured',
      file: 'www/tools/check-doc-figures.ts',
      line: 1,
      value: page,
      message:
        `${page} carries measured numbers owned by check:doc-figures but is outside the doc-claims corpus; ` +
        'add it to the covered set so its prose stays checked',
    });
  }
  return findings;
}

// ─────────────────────────────────────────────────────────────────────────────
// Runner
// ─────────────────────────────────────────────────────────────────────────────

export interface CheckInput {
  root: string;
  files: Map<string, string>;
  authorities: Authorities;
  allowlist?: readonly AllowEntry[];
  canonical: { command: string; shape: (command: string) => string };
  ciStepEvidence?: ReadonlyMap<string, CiStepEvidence>;
  /** Pages whose measured numbers check:doc-figures owns (coverage assertion). */
  measuredPages?: string[];
}
export function checkCompatPromises(files: Map<string, string>): Finding[] {
  const findings: Finding[] = [];
  for (const [file, text] of files) {
    for (const { pattern, why } of BANNED_COMPAT_PHRASES) {
      for (const match of text.matchAll(pattern)) {
        findings.push({
          rule: 'compat-promise',
          file,
          line: lineOf(text, match.index ?? 0),
          value: match[0],
          message: `banned compatibility promise "${match[0]}" — ${why}`,
        });
      }
    }
  }
  return findings;
}

export function checkDocClaims(input: CheckInput): Finding[] {
  const corpus: Corpus = {
    authorities: {
      ...input.authorities,
      ciSteps: input.ciStepEvidence ?? input.authorities.ciSteps,
    },
    allowlist: input.allowlist ?? ALLOWLIST,
  };
  const { files } = input;
  return [
    ...validateAllowlist(corpus.allowlist).map((message) => ({
      rule: 'path' as ClaimRule,
      file: '(allowlist)',
      line: 1,
      value: '',
      message,
    })),
    ...checkVersions(files, corpus),
    ...checkSubpaths(files, corpus),
    ...checkInstallCommands(files, corpus, input.canonical),
    ...checkCommands(files, corpus),
    ...checkGateCounts(files, corpus),
    ...checkCiClaims(files, corpus),
    ...checkAdrReferences(files, corpus),
    ...checkPathReferences(files, corpus, input.root),
    ...checkParity(files, corpus),
    ...checkLedeBudget(files, corpus),
    ...checkPackageCounts(files, corpus),
    ...checkMeasuredCoverage(files, corpus, input.measuredPages ?? []),
    ...checkCompatPromises(files),
  ].sort((left, right) =>
    left.file === right.file ? left.line - right.line : left.file.localeCompare(right.file),
  );
}
