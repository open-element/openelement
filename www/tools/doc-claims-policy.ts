/**
 * The doc-claims POLICY layer (ADR-0189 split of www/tools/check-doc-claims.ts):
 * the declared narrative-class inventory, the allowlist schema + entries and
 * the literal compat-promise bans. Data and its own validation only — reading
 * the prose and its authorities stays in the authorities/check modules.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Claim classes the gate does NOT decide (printed by --report).
// ─────────────────────────────────────────────────────────────────────────────

export const NARRATIVE_CLASSES: ReadonlyArray<{ name: string; why: string }> = [
  {
    name: 'comparisons and positioning',
    why: 'relative judgements ("leaner than X", "the faster path") have no authority file to agree with',
  },
  {
    name: 'design rationale and history',
    why: 'why a decision was taken is an argument, not a derived fact; ADRs own it',
  },
  {
    name: 'cost and performance prose',
    why:
      'measured OUTPUT is owned by check:doc-figures for the pages it measures (architecture/architecture.md, ±1% raw / ±3% gzip rows); ' +
      'rounded figures stated in prose ("about 2 KB gzipped", a pasted dev-server transcript) are approximations with no ' +
      'authority file, so this gate only asserts that the measured pages stay inside the corpus',
  },
  {
    name: 'roadmap and maturity statements',
    why: 'future intent is a plan, not a fact; the roadmap page derives its version rows from release-state — except literal banned policy phrases, which rule `compat-promise` decides as tokens',
  },
  {
    name: 'API semantics and examples',
    why: 'behaviour is owned by the code and its tests; check:content compiles example fences',
  },
  {
    name: 'translated prose',
    why: 'the zh pages must carry the same facts, but their wording is a translation choice — parity is checked at the file level, not sentence by sentence',
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Allowlist — each entry is a debt note with a reason.
// ─────────────────────────────────────────────────────────────────────────────

export interface AllowEntry {
  rule: ClaimRule;
  /** Exact value the rule would otherwise flag. */
  value: string;
  /** Restrict to one covered file; omitted = any covered file. */
  file?: string;
  reason: string;
}

export type ClaimRule =
  | 'version'
  | 'subpath'
  | 'install-command'
  | 'cli-command'
  | 'task-command'
  | 'gate-count'
  | 'gate-count-ci'
  | 'ci-job'
  | 'ci-instances'
  | 'adr'
  | 'path'
  | 'parity'
  | 'lede'
  | 'measured'
  | 'compat-promise';

export const ALLOWLIST: readonly AllowEntry[] = [
  {
    rule: 'version',
    value: '1.0.0',
    reason:
      'the 1.0 line / final release identifier, named as a target; no manifest can carry an unpublished final version',
  },
  {
    rule: 'version',
    value: '1.0.0-alpha.1',
    reason:
      'the historic first public baseline, documented as history in the internal release procedure (not published)',
  },
  {
    rule: 'version',
    value: '1.0.3',
    reason:
      'the retired Deno-era line, recorded as history in the internal Deno diagnostic-exception record (not published)',
  },
  {
    rule: 'version',
    value: '2.9.0',
    reason:
      'the retired Deno-era pin, recorded as history in the internal Deno porting records (not published)',
  },
  {
    rule: 'version',
    value: '2.9.6',
    reason:
      'the retired Deno-era pin, recorded as history in the internal Deno diagnostic-exception record (not published)',
  },
  {
    rule: 'version',
    value: '3.0.0',
    reason:
      'nitro@3.0.0 is named to explain why nitro is not declared as a peer; it is not a workspace pin',
  },
  {
    rule: 'version',
    value: '3.0.260610',
    reason: 'a Cloudflare compatibility date (nitro@3.0.260610-beta), not a release version',
  },
  {
    rule: 'path',
    value: 'packages/router/src/vite/internal/island-css.ts',
    reason:
      'a historical path in the shim inventory: the module moved; the row records the retired shim',
  },
  {
    rule: 'path',
    value: 'packages/router/src/lit-ssr.ts',
    reason:
      'a historical path in the shim inventory: the first-party Lit renderer retirement (ADR-0152, 2026-11-08) deleted the module; the rows record the retired shim',
  },
  {
    rule: 'path',
    value: 'packages/router/src/lit.ts',
    reason:
      'a historical path in the shim inventory: the first-party Lit renderer retirement (ADR-0152, 2026-11-08) deleted the lit renderer entry; the row records the retired renderer-adapter seam',
  },
  {
    rule: 'path',
    value: 'packages/router/src/navigation/pushstate-fallback.ts',
    reason:
      'a historical path in the shim inventory: the A18-03 P1 Navigation-API migration (ADR-0188) deleted the pushstate fallback driver; the row records the retired shim',
  },
  {
    rule: 'path',
    value: 'www/app/data/_generated-release-line.ts',
    reason:
      'a generated (gitignored) module: it exists after generate:all, never in a fresh checkout; check:content-data owns its content',
  },
];

/** Check the allowlist itself: every entry carries a reason a reviewer can judge. */
export function validateAllowlist(entries: readonly AllowEntry[] = ALLOWLIST): string[] {
  const problems: string[] = [];
  entries.forEach((entry, index) => {
    const where = `allowlist[${index}] (${entry.rule}:${entry.value})`;
    if (typeof entry.reason !== 'string' || entry.reason.trim().length < 20) {
      problems.push(
        `${where} needs a reason of at least 20 characters — an unexplained exemption is a mute button`,
      );
    }
    if (typeof entry.value !== 'string' || entry.value.trim() === '') {
      problems.push(`${where} has no value to exempt`);
    }
  });
  return problems;
}
// ─────────────────────────────────────────────────────────────────────────────
// Policy bans — literal wording a retired decision forbids.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * P-1/P-5 (ADR-0173) retire the Class/Decorator authoring API with NO
 * compatibility adapter. A public page promising continued compatibility or
 * "no rewrite needed" contradicts approved policy; the wording is a literal
 * token, not a narrative judgement. ADRs are outside the covered corpus, so
 * their historical text stays untouched.
 */
export const BANNED_COMPAT_PHRASES: ReadonlyArray<{ pattern: RegExp; why: string }> = [
  {
    pattern: /(?:旧|已有|现有)\s*class[^\n。；]{0,40}(?:继续兼容|保留兼容|无需(?:立即)?重写)/g,
    why: 'P-1/P-5 retire the class API; no compatibility period is offered',
  },
  {
    pattern: /class\s*(?:作者\s*)?API[^\n。；]{0,16}(?:继续兼容|保留兼容|提供兼容层|保留兼容期)/g,
    why: 'no compatibility adapter is built for the retired class API',
  },
  {
    pattern:
      /class\s+(?:authoring\s+)?API[^\n.]{0,48}(?:remains compatible|compatibility adapter|no rewrite needed)/gi,
    why: 'English pages must not promise class API compatibility either',
  },
  {
    pattern: /(?:existing|old|legacy)\s+class\s+users?[^\n.]{0,64}rewrite/gi,
    why: 'P-1/P-5 offer no migration window; "no rewrite needed" promises one',
  },
  {
    pattern:
      /compatible\s+(?:old|legacy)\s+classes|Lit\s+compatibility\s+(?:stays|remains|is)\s+maintained/gi,
    why: 'no old-class or Lit compatibility lane survives the approved retirements',
  },
];
