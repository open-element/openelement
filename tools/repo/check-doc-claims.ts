import { measuredPages } from './check-doc-figures.ts';
import process from 'node:process';
import {
  type ClaimRule,
  ALLOWLIST,
  RETIRED_API_TOKENS,
  NARRATIVE_CLASSES,
  validateAllowlist,
  type AllowEntry,
  BANNED_COMPAT_PHRASES,
} from './doc-claims-policy.ts';
import {
  coveredFiles,
  retiredSymbols,
  currentApiFiles,
  readAuthorities,
  repoRoot,
  type Authorities,
} from './doc-claims-authorities.ts';
import { join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { emitSummary } from './checker-io.ts';
import {
  type Corpus,
  type Finding,
  checkCommands,
  checkInstallCommands,
  checkSubpaths,
  checkVersions,
  lineOf,
  report,
} from './doc-claims-text.ts';

/**
 * The doc-claims structure checks (ADR-0189 split of
 * tools/repo/check-doc-claims.ts): CI counts, ADR and path references,
 * bilingual parity, the lede budget, package counts, measured-coverage parity,
 * the compat-promise ban check and the `checkDocClaims` runner.
 */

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

/** 6. CI job names and the qualification job/instance counts. */
function checkCiClaims(files: Map<string, string>, corpus: Corpus): Finding[] {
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
function checkAdrReferences(files: Map<string, string>, corpus: Corpus): Finding[] {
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
        `references ADR-${match[1]}, which has no ADR file in docs/adr`,
      );
    }
  }
  return findings;
}

/** 8. Backticked repository paths must exist. */
function checkPathReferences(files: Map<string, string>, corpus: Corpus, root: string): Finding[] {
  const findings: Finding[] = [];
  const pattern =
    /`(?:node )?((?:packages|tools|tests|docs|www|apps|benchmarks)\/[A-Za-z0-9._/-]+\.(?:ts|tsx|json|md|yml|yaml|css|tmpl))(?: [^`\n]*)?`/g;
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
function checkLedeBudget(files: Map<string, string>, corpus: Corpus): Finding[] {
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
function checkPackageCounts(files: Map<string, string>, corpus: Corpus): Finding[] {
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
      file: 'tools/repo/check-doc-figures.ts',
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

interface CheckInput {
  root: string;
  files: Map<string, string>;
  authorities: Authorities;
  allowlist?: readonly AllowEntry[];
  canonical: { command: string; shape: (command: string) => string };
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
    authorities: input.authorities,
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

export function containsRetiredApiToken(text: string, token: string): boolean {
  // Match the complete subpath segment. A period can end a sentence or start
  // a filename suffix, while a slash can continue a reference to the subpath.
  if (token === '/preact') return /\/preact(?![\w-]|\.[\w.-])/.test(text);
  return text.includes(token);
}

export function checkRetiredApi(file: string, text: string, retired: Set<string>): Finding[] {
  const findings: Finding[] = [];
  function fail(value: string, line: number) {
    findings.push({
      rule: 'retired-api',
      file,
      line,
      value,
      message: 'retired API reference ' + value,
    });
  }
  // Wrapped blockquotes can describe a retired list over multiple lines.
  let quote = false;
  for (const [index, line] of text.split('\n').entries()) {
    const quoted = line.trimStart().startsWith('>');
    if (!quoted) quote = false;
    const historical = /retired|已退役/i.test(line);
    if (quoted && historical) quote = true;
    if (quote || historical) continue;
    for (const token of RETIRED_API_TOKENS)
      if (containsRetiredApiToken(line, token)) fail(token, index + 1);
  }
  const NAMED_IMPORT =
    /import\s+(?:type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([^}]*)\}\s*from\s*['"](@openelement\/[^'"]+)['"]/g;

  for (const match of text.matchAll(NAMED_IMPORT)) {
    for (const entry of match[1]!.split(',')) {
      const name = entry
        .trim()
        .replace(/^type\s+/, '')
        .split(/\s+as\s+/)[0]!;
      if (retired.has(name)) fail(name, lineOf(text, match.index!));
    }
  }
  return findings;
}
/** Check documented facts against workspace and CI data. Use --report to inspect coverage. */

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
  const authorities = await readAuthorities(repoRoot);
  const { buildInstallCommand, commandShape } = await import('./install-command.ts');
  const install = await buildInstallCommand();
  const findings = checkDocClaims({
    root: repoRoot,
    files,
    authorities,
    canonical: { command: install.command, shape: commandShape },
    measuredPages,
  });

  const retired = retiredSymbols(repoRoot);
  for (const file of currentApiFiles(repoRoot)) {
    const text = files.get(file) ?? readFileSync(join(repoRoot, file), 'utf8');
    findings.push(...checkRetiredApi(file, text, retired));
  }
  const counts = new Map<ClaimRule, number>();
  for (const finding of findings) counts.set(finding.rule, (counts.get(finding.rule) ?? 0) + 1);

  if (reportMode) {
    console.error(`doc-claims inventory: ${files.size} covered files`);
    console.error(
      `authorities: ${authorities.versions.size} known versions, ${authorities.exportsByPackage.size} package export maps, ` +
        `${authorities.ciJobs.size} CI jobs, ${authorities.adrIds.size} ADRs`,
    );
    console.error(`claims failing: ${findings.length}`);
    for (const [rule, count] of [...counts].sort()) console.error(`  ${rule}: ${count}`);
    console.error('narrative classes excluded from machine checking:');
    for (const narrative of NARRATIVE_CLASSES)
      console.error(`  - ${narrative.name}: ${narrative.why}`);
    console.error(`allowlist entries (each with a reason): ${ALLOWLIST.length}`);
    if (findings.length === 0) return;
  }

  if (findings.length > 0) {
    console.error('doc-claims check failed (a documented fact disagrees with its authority):');
    for (const finding of findings) {
      console.error(`- ${finding.file}:${finding.line} [${finding.rule}] ${finding.message}`);
    }
    process.exit(1);
  }
  emitSummary(
    `doc-claims check passed (${files.size} files, ${authorities.versions.size} known versions, ` +
      `${authorities.ciJobs.size} CI jobs).`,
  );
}

if (import.meta.main) await main();
