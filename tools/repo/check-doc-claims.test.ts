import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { SITE_ORIGIN } from '../../www/app/site-ui/site-url.ts';
import { gitTrackedPaths, gitIgnoredPaths, splitTableCells } from './check-seams-evidence.ts';
/**
 * doc-claims tests: the rules must fail on a seeded drift and pass on the
 * authoritative text. Each test seeds ONE wrong claim into an otherwise valid
 * corpus, so a passing run cannot hide a rule that stopped firing.
 */
import { describe, expect, test } from 'vitest';
import { RETIRED_API_TOKENS, ALLOWLIST, validateAllowlist } from './doc-claims-policy.ts';
import {
  checkCompatPromises,
  checkRetiredApi,
  containsRetiredApiToken,
  checkDocClaims,
  checkMeasuredCoverage,
  checkParity,
  countValue,
} from './check-doc-claims.ts';
import { codeSpans } from './doc-claims-text.ts';
import { repoRoot, readAuthorities, type Authorities } from './doc-claims-authorities.ts';

import { commandShape } from './install-command.ts';

const canonical = { command: 'npm create @openelement my-app', shape: commandShape };

function authorities(overrides: Partial<Authorities> = {}): Authorities {
  return {
    versions: new Set(['1.0.0-alpha.15', '1.0.0-alpha.14', '8.0.16', '6.0.3', '24.18.0']),
    exportsByPackage: new Map([
      ['@openelement/router', new Set(['.', './vite', './cli/build', './cli/start'])],
      ['@openelement/create', new Set(['.', './install-command'])],
    ]),
    scriptsByPackage: new Map([
      ['root', new Set(['check', 'verify', 'gate:release'])],
      ['@openelement/tools-repo', new Set(['typecheck', 'seams:check'])],
      ['@openelement/www', new Set(['build', 'check:doc-claims'])],
    ]),
    scriptsByDirectory: new Map([
      ['.', new Set(['check', 'verify'])],
      ['tools/repo', new Set(['typecheck', 'seams:check'])],
      ['www', new Set(['build', 'check:doc-claims'])],
    ]),
    templateScripts: new Set(['dev', 'build', 'start', 'test', 'fmt', 'lint', 'typecheck']),
    cliSubcommands: new Set(['dev', 'build', 'start', 'version']),
    ciJobs: new Map([
      ['lint', 1],
      ['test', 1],
      ['e2e-full', 2],
    ]),
    workflowJobs: new Set(['lint', 'test', 'e2e-full', 'ci-evidence']),
    requiredCiJobs: ['lint', 'test', 'e2e-full'],
    publishedPackages: ['@openelement/protocol', '@openelement/element', '@openelement/create'],
    adrIds: new Set(['0161']),
    ...overrides,
  };
}

/** Findings of one rule only: the runner checks every rule, a test asserts one. */
function pick(findings: ReturnType<typeof run>, ...rules: string[]) {
  return findings.filter((finding) => rules.includes(finding.rule));
}

function run(files: Record<string, string>, overrides: Partial<Authorities> = {}) {
  return checkDocClaims({
    root: '/repo',
    files: new Map(Object.entries(files)),
    authorities: authorities(overrides),
    canonical,
    measuredPages: [],
  });
}

describe('version literals', () => {
  test('an unpublished version is a finding, a published one is not', () => {
    const findings = pick(
      run({ 'README.md': 'Source tree is `1.0.0-alpha.15`; not `1.0.0-alpha.99`.' }),
      'version',
    );
    expect(findings.map((finding) => finding.value)).toEqual(['1.0.0-alpha.99']);
  });

  test('dependency pins count as known versions', () => {
    expect(pick(run({ 'README.md': '`vite` is pinned at 8.0.16.' }), 'version')).toEqual([]);
  });

  test('an allowlisted historic version is exempt, with a reason on file', () => {
    const entry = ALLOWLIST.find((candidate) => candidate.value === '1.0.0');
    expect(entry?.reason.length ?? 0).toBeGreaterThan(20);
    expect(pick(run({ 'README.md': 'The final 1.0.0 release.' }), 'version')).toEqual([]);
  });

  test('a version inside an address literal is not a claim', () => {
    expect(pick(run({ 'README.md': 'Bind to 127.0.0.1 only.' }), 'version')).toEqual([]);
  });

  test('engine build numbers pass in an evidence record, whatever their digits', () => {
    const evidence = 'docs/release/evidence.md';
    // The real shape: the three engines a qualification run used.
    expect(
      pick(
        run({ [evidence]: 'every engine (chromium 147.0.7727.15, firefox 148.0.2, webkit 26.4)' }),
        'version',
      ),
    ).toEqual([]);
    // The class is a SHAPE, not a value: an unseen build still passes here, so
    // the exemption cannot rot into a list of blessed numbers.
    expect(pick(run({ [evidence]: 'firefox 999.999.999' }), 'version')).toEqual([]);
    // docs/release holds qualification evidence too.
    expect(pick(run({ 'docs/release/evidence.md': 'chromium 147.0.7727.15' }), 'version')).toEqual(
      [],
    );
  });

  test('the same engine number outside an evidence record stays red', () => {
    const findings = pick(
      run({ 'README.md': 'Tested on firefox 148.0.2, chromium and webkit.' }),
      'version',
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain('evidence-class');
  });

  test('a tree version stays red even inside the evidence record', () => {
    const findings = pick(
      run({ 'docs/release/evidence.md': 'the source line is 1.0.0-alpha.99' }),
      'version',
    );
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain('not a tree version');
  });
});

describe('package subpaths', () => {
  test('installed manuals resolve only at the generated export of a shipped package', async () => {
    const { exportsByPackage } = await readAuthorities();
    const check = (path: string) =>
      pick(run({ 'README.md': `Read \`${path}\`.` }, { exportsByPackage }), 'subpath');
    expect(check('@openelement/router/agent-docs.json')).toEqual([]);
    expect(check('@openelement/router/agent-doc.json')).toHaveLength(1);
    expect(exportsByPackage.get('@acme/leaf-kit')?.has('./agent-docs.json')).toBe(false);
  });

  test('a retired subpath is a finding', () => {
    const findings = pick(
      run({ 'packages/router/README.md': 'Import `@openelement/router/cli/deploy`.' }),
      'subpath',
    );
    expect(findings[0]!.value).toBe('@openelement/router/cli/deploy');
  });

  test('a live subpath passes, and an unknown package is its own finding', () => {
    expect(pick(run({ 'README.md': 'Use `@openelement/router/cli/build`.' }), 'subpath')).toEqual(
      [],
    );
    const findings = pick(run({ 'README.md': 'Use `@openelement/nope/thing`.' }), 'subpath');
    expect(findings[0]!.message).toContain('not a published package');
  });
});

describe('commands', () => {
  test('a renamed task is a finding', () => {
    const findings = pick(
      run({ 'CONTRIBUTING.md': 'Run `vp run chek` before pushing.' }),
      'task-command',
    );
    expect(findings).toHaveLength(1);
  });

  test('a live task and a directory-scoped task pass', () => {
    expect(
      pick(
        run({
          'CONTRIBUTING.md':
            'Run `vp run check`, `vp run --no-cache --fail-if-no-match --filter @openelement/tools-repo typecheck`.',
        }),
        'task-command',
      ),
    ).toEqual([]);
    expect(
      pick(
        run({ 'CONTRIBUTING.md': 'Run `pnpm --dir tools/repo run typecheck`.' }),
        'task-command',
      ),
    ).toEqual([]);
  });

  test('the canonical filter form resolves the task in the selected package', () => {
    const canonical = 'vp run --no-cache --fail-if-no-match --filter';
    expect(
      pick(
        run({
          'CONTRIBUTING.md': `Run \`${canonical} @openelement/www check:doc-claims\`.`,
        }),
        'task-command',
      ),
    ).toEqual([]);
    // The task exists elsewhere, but not in the filtered package: the old
    // whole-workspace lookup waved it through, the filter form must not.
    const wrongPackage = pick(
      run({ 'CONTRIBUTING.md': `Run \`${canonical} @openelement/www typecheck\`.` }),
      'task-command',
    );
    expect(wrongPackage).toHaveLength(1);
    expect(wrongPackage[0]!.message).toContain('declares no such script');
    const unknownPackage = pick(
      run({ 'CONTRIBUTING.md': `Run \`${canonical} @openelement/ghost typecheck\`.` }),
      'task-command',
    );
    expect(unknownPackage).toHaveLength(1);
    expect(unknownPackage[0]!.message).toContain('not a workspace package');
  });

  test('the pkg#task specifier is a form defect, never a task lookup', () => {
    // Measured on vp 1.0.0: the specifier exits 0 without running anything
    // when the package does not resolve, and --fail-if-no-match is inert.
    for (const command of [
      'vp run --no-cache --fail-if-no-match @openelement/tools-repo#typecheck',
      'vp run @openelement/tools-repo#typecheck',
    ]) {
      const findings = pick(run({ 'CONTRIBUTING.md': `Run \`${command}\`.` }), 'task-command');
      expect(findings, command).toHaveLength(1);
      expect(findings[0]!.message).toContain('internal gate-step specifier');
      expect(findings[0]!.message).toContain('--filter');
    }
  });

  test('a router bin subcommand that does not exist is a finding', () => {
    const findings = pick(
      run({ 'packages/router/README.md': 'Then `oe deploy` the app.' }),
      'cli-command',
    );
    expect(findings).toHaveLength(1);
    expect(
      pick(
        run({ 'packages/router/README.md': 'Then `oe build` and `oe start --mode=preview`.' }),
        'cli-command',
      ),
    ).toEqual([]);
  });

  test('example and starter scripts come from their real manifests', async () => {
    const { templateScripts: scripts, scriptsByDirectory, ciJobs } = await readAuthorities();
    expect(scriptsByDirectory.get('oros')?.size).toBeGreaterThan(0);
    expect(scriptsByDirectory.get('oros-site')?.has('build')).toBe(true);
    expect(ciJobs.get('packed-consumer-matrix')).toBe(2);
    expect(scripts.has('preview')).toBe(true);
    expect(scripts.has('manual')).toBe(true);
    expect(scripts.has('nonexistent-example-command')).toBe(false);
  });

  test('generated-project scripts are in the task universe', () => {
    expect(
      pick(
        run({ 'www/content/docs/guide/tutorial.md': 'Run `npm run dev` and `npm run build`.' }),
        'task-command',
      ),
    ).toEqual([]);
  });
});

describe('CI claims', () => {
  test('a job name no workflow declares is a finding', () => {
    const findings = pick(
      run({ 'CONTRIBUTING.md': 'the `packs` job owns the tarballs' }),
      'ci-job',
    );
    expect(findings.filter((finding) => finding.value === 'packs')).toHaveLength(1);
  });

  test('a qualification instance count must match the workflow', () => {
    const findings = pick(
      run({ 'CONTRIBUTING.md': 'every one of the three qualification job IDs (nine instances)' }),
      'ci-job',
    );
    expect(findings.some((finding) => finding.message.includes('nine'))).toBe(true);
  });
});

describe('references and parity', () => {
  test('an ADR that does not exist is a finding', () => {
    const findings = pick(run({ 'README.md': 'See ADR-0161 and ADR-9999.' }), 'adr');
    expect(findings.map((finding) => finding.value)).toEqual(['ADR-9999']);
  });

  test('a missing locale twin is a finding', () => {
    const findings = checkParity(new Map([['www/content/docs/guide/x.md', '# X']]), {
      authorities: authorities(),
      allowlist: [],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0]!.message).toContain('x.zh.md');
  });

  test('a lede over the 160-character budget is a finding', () => {
    const long = 'a'.repeat(161);
    const findings = run({
      'www/content/docs/guide/x.md': `---\ntitle: 'X'\nlede: '${long}'\n---\n`,
    });
    const finding = findings.find((candidate) => candidate.rule === 'lede');
    expect(finding).toBeDefined();
    // The finding carries its own evidence (the bug printed `undefined` here
    // because the report call passed its message in the value slot).
    expect(finding!.message).toBe(
      `lede is ${long.length} characters; the meta-description budget is 160`,
    );
    expect(finding!.value).toBe(long);
    expect(finding!.line).toBeGreaterThan(0);
  });

  test('a package count that disagrees with the release line is a finding', () => {
    const findings = run({
      'README.md':
        'From this release the six packages (`protocol`, `element`) publish as one line.',
    });
    expect(findings.some((finding) => finding.message.includes('publishes 3'))).toBe(true);
  });
});

describe('allowlist and coverage', () => {
  test('an exemption without a reason fails the allowlist itself', () => {
    expect(
      validateAllowlist([{ rule: 'version', value: '9.9.9', reason: 'because' }]),
    ).toHaveLength(1);
    expect(
      validateAllowlist([
        {
          rule: 'version',
          value: '9.9.9',
          reason: 'a historic version recorded for migration context',
        },
      ]),
    ).toEqual([]);
  });

  test('a measured page outside the corpus is a coverage gap', () => {
    const findings = checkMeasuredCoverage(
      new Map([['a.md', '']]),
      { authorities: authorities(), allowlist: [] },
      ['a.md', 'b.md'],
    );
    expect(findings.map((finding) => finding.value)).toEqual(['b.md']);
  });
});

describe('extraction primitives', () => {
  test('code spans skip placeholders but keep fenced commands', () => {
    const spans = codeSpans('Use `vp run check`.\n\n```bash\nnpm run dev\n```\n');
    expect(spans.map((span) => span.value)).toEqual(['vp run check', 'npm run dev']);
  });

  test('count words and digits agree', () => {
    expect(countValue('sixteen')).toBe(16);
    expect(countValue('16')).toBe(16);
    expect(countValue('nonsense')).toBeNull();
  });
});

describe('compat-promise policy ban', () => {
  test('fires when a public page promises class compatibility', () => {
    const findings = checkCompatPromises(
      new Map([
        ['www/content/articles/example.md', '旧 class 用户无需立即重写项目。'],
        [
          'www/content/articles/example-en.md',
          'Existing class users will not need to rewrite immediately. Compatible old classes share a backend.',
        ],
      ]),
    );
    expect(findings.length).toBeGreaterThanOrEqual(2);
    expect(findings.every((finding) => finding.rule === 'compat-promise')).toBe(true);
  });

  test('stays quiet on the approved no-adapter wording', () => {
    const findings = checkCompatPromises(
      new Map([
        [
          'www/content/articles/example.md',
          'Class/Decorator 作者 API 已批准退役（P-1/P-5），不提供兼容层或迁移期。旧 class 作者 API 退役、无兼容层。',
        ],
        [
          'www/content/articles/example-en.md',
          'The Class/Decorator authoring API is approved for retirement with no compatibility adapter; the old class authoring API is retired with no compatibility layer.',
        ],
      ]),
    );
    expect(findings).toEqual([]);
  });
});

test('the developer contract resolves root tasks, workspace flags and direct tool paths', () => {
  const findings = run({
    'docs/agent-contract.md':
      '`vp run typecheck`\n`vp run --filter @openelement/www build`\n`node tools/repo/missing.ts --check`',
  });
  expect(pick(findings, 'task-command')).toHaveLength(2);
  expect(pick(findings, 'path')).toHaveLength(1);
});

const CONTRACT_PATH = 'docs/agent-contract.md';

test('generated file claims match the tracked tree and ignore rules', async () => {
  const text = await readFile(join(repoRoot, CONTRACT_PATH), 'utf8');
  const section = text.split('## Generated files')[1]?.split('\n## ')[0] ?? '';
  const rows = section
    .split('\n')
    .filter((line) => line.startsWith('|'))
    .slice(2);
  expect(rows.length).toBeGreaterThan(0);
  const tracked = [...gitTrackedPaths(repoRoot)!];
  const probes: string[] = [];
  for (const row of rows) {
    const [surface, state] = splitTableCells(row);
    const pattern = /^`([^`]+)`/.exec(surface!)?.[1];
    const claimed = /^\*\*(Tracked|Git-ignored)\*\*/.exec(state!)?.[1];
    if (!pattern || !claimed) throw new Error('Malformed generated file claim ' + row);
    expect(
      tracked.some((path) => posix.matchesGlob(path, pattern)),
      pattern,
    ).toBe(claimed === 'Tracked');
    if (claimed === 'Git-ignored')
      probes.push(pattern.replace('/**', '/probe/item').replaceAll('*', 'probe'));
  }
  expect(gitIgnoredPaths(probes, repoRoot)).toEqual(new Set(probes));
});
test('llms.txt links point to the site or a real repository path', async () => {
  const text = await readFile(join(repoRoot, 'www/public/llms.txt'), 'utf8');
  expect(text).toContain(CONTRACT_PATH);
  for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (href!.startsWith(SITE_ORIGIN + '/')) continue;
    const path =
      /^https:\/\/github\.com\/open-element\/openelement\/(?:blob|tree)\/[^/]+\/([^#]+)/.exec(
        href!,
      )?.[1];
    expect(path && existsSync(join(repoRoot, path)), href).toBe(true);
  }
});

test('documented diagnostics match the protocol and build CLI', async () => {
  const read = (path: string) => readFile(join(repoRoot, path), 'utf8');
  const doc = await read(CONTRACT_PATH);
  const protocol = await read('packages/protocol/src/diagnostics.ts');
  const cli =
    (await read('packages/router/src/cli/diagnostics-exit.ts')) +
    (await read('packages/router/src/cli/cli.ts'));
  for (const token of [
    'openelement.diagnostics/1',
    'parseDiagnosticReport',
    'DiagnosticEnvelope',
  ]) {
    expect(doc).toContain(token);
    expect(protocol).toContain(token);
  }
  for (const flag of ['--diagnostics=json', '--diagnostics-file=']) {
    expect(doc).toContain(flag);
    expect(cli).toContain(flag);
  }
});
test('no retired token names a package the workspace still publishes', async () => {
  const live = (await readAuthorities()).scriptsByPackage;
  const collisions = RETIRED_API_TOKENS.filter((token) => live.has(token));
  expect(
    collisions,
    `retired token(s) name a live workspace package: ${collisions.join(', ')} — every ` +
      'legitimate reference to it would be reported as a retired reference',
  ).toEqual([]);
});

test('the hand list keeps the genuinely retired historical entries', () => {
  // Anti-gutting guard: these names are not published by the current line, so
  // the scan must keep catching them. Without this, reaching GREEN by
  // emptying the list would look identical to fixing a stale entry.
  for (const token of [
    '@openelement/app',
    '@openelement/adapter-vite',
    'adapter-vite',
    '@openelement/core',
    '@openelement/signal',
    '@openelement/content',
    '@openelement/ssg',
    '/preact',
    'preact-render-to-string',
  ]) {
    expect(RETIRED_API_TOKENS, `${token} must stay retired`).toContain(token);
  }
});

test('the retired Preact subpath matches a complete segment', () => {
  for (const reference of [
    'packages/element/src/internal/signal/preact-engine.ts',
    './preact.ts',
    '@openelement/element/preact_adapter',
  ]) {
    expect(containsRetiredApiToken(reference, '/preact'), reference).toBe(false);
  }
  for (const reference of [
    '/preact',
    'See /preact.',
    '`app/preact`',
    'import * as preact from "@openelement/app/preact";',
    'import * as preact from "@openelement/element/preact";',
    '@openelement/app/preact/client',
  ]) {
    expect(containsRetiredApiToken(reference, '/preact'), reference).toBe(true);
  }
});

test('retired import checks preserve historical quotes and reject renamed imports', () => {
  const findings = checkRetiredApi(
    'guide.md',
    [
      '> Retired:',
      '> @openelement/app',
      'import type { OldName as Current } from "@openelement/element";',
      'Use @openelement/core',
    ].join('\n'),
    new Set(['OldName']),
  );
  expect(findings.map((f) => f.value).sort()).toEqual(['@openelement/core', 'OldName']);
});
