/**
 * vp selector vocabulary and tokenization: the allow marker, the canonical fail-if-no-match form, the violation/scan types, invocation splitting and the vp executable/run-argv recognizers.
 */
import { CANONICAL_PACKAGE_COMMAND, VP_FAIL_IF_NO_MATCH } from './vp-run-form.ts';

export const ALLOW_MARKER = 'vp-selector-flags-allow:';
export const FAIL_FLAG = VP_FAIL_IF_NO_MATCH;
export const FLAG_EXEMPT_WHERE = 'a --filter selection must carry --fail-if-no-match';
/** The canonical, fail-closed shape the advice and the tooling both emit. */
export const EFFECTIVE_FORM = CANONICAL_PACKAGE_COMMAND;

export type ViolationKind = 'specifier-form' | 'no-flag' | 'no-task';

export interface Violation {
  kind: ViolationKind;
  /** Repository-relative path of the file carrying the invocation. */
  file: string;
  /** 1-based line, or 0 when the invocation comes from a JSON script value. */
  line: number;
  /** The offending invocation, whitespace-normalized. */
  invocation: string;
  detail: string;
}

export interface SelectorFacts {
  /** Workspace package name → declared script keys. */
  packages: Map<string, Set<string>>;
}

export interface ScanReport {
  violations: Violation[];
  /** Package-qualified invocations that carried the flag. */
  protectedCount: number;
  /** Package-qualified invocations exempted by a written reason. */
  exemptions: Array<{ file: string; line: number; reason: string }>;
  /** Every package-qualified invocation seen, protected or not. */
  qualifiedCount: number;
  filesScanned: number;
}

// ---------------------------------------------------------------------------
// Shell-lite tokenizer
// ---------------------------------------------------------------------------

/**
 * Split one shell command line into the invocations it can contain. The
 * metacharacters split; quoting is respected so a `#` inside a specifier is
 * never mistaken for a comment, and a trailing `# comment` never becomes a
 * token. This is a scanner, not a shell: it exists to find `vp run` argv, and
 * anything it cannot understand is left as a token rather than silently
 * dropped.
 */
export function splitInvocations(line: string): string[][] {
  const invocations: string[][] = [];
  let tokens: string[] = [];
  let token = '';
  let quote: '"' | "'" | undefined;
  const pushToken = (): void => {
    if (token !== '') tokens.push(token);
    token = '';
  };
  const pushInvocation = (): void => {
    pushToken();
    if (tokens.length > 0) invocations.push(tokens);
    tokens = [];
  };
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]!;
    if (quote !== undefined) {
      if (ch === quote) quote = undefined;
      else token += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '#' && token === '') {
      // A `#` that starts a token is a shell comment; inside a token it is the
      // package/task separator (`@scope/pkg#task`).
      break;
    }
    if (ch === ' ' || ch === '\t') {
      pushToken();
      continue;
    }
    if (ch === ';' || ch === '&' || ch === '|') {
      pushInvocation();
      continue;
    }
    token += ch;
  }
  pushInvocation();
  return invocations;
}

/**
 * True when a token names the vp CLI: `vp`, a path-prefixed `…/vp` (a git hook
 * must spell the binary with its path — it inherits no node_modules/.bin
 * PATH), or a Windows shim (`vp.cmd`, `vp.exe`, `vp.ps1`). Anything else that
 * merely contains those letters is not the CLI.
 */
export function isVpExecutable(token: string): boolean {
  const base = token.slice(token.lastIndexOf('/') + 1);
  return base === 'vp' || /^vp\.(cmd|exe|ps1)$/i.test(base);
}

/** The `vp run …` argv of one invocation, or null when it is not one. */
export function vpRunArgv(tokens: readonly string[]): string[] | null {
  for (const [index, token] of tokens.entries()) {
    if (!isVpExecutable(token)) continue;
    if (tokens[index + 1] !== 'run') return null;
    return tokens.slice(index + 2);
  }
  return null;
}

/**
 * Cheap pre-filter before tokenizing: can this text carry a `vp run`? Kept
 * deliberately permissive (the exact judgement is `vpRunArgv`'s) but narrower
 * than "contains vp": a line that merely mentions the CLI in prose is not
 * tokenized.
 */
export function mentionsVpRun(text: string): boolean {
  return /(?:^|[\s;&|("'=])(?:[^\s;&|("'=]*\/)?vp(?:\.[a-z]+)?\s+run(?:\s|$)/.test(text);
}

// ---------------------------------------------------------------------------
// One invocation → violations
// ---------------------------------------------------------------------------

export interface InvocationContext {
  file: string;
  line: number;
  /** The raw line / script value, used for the exemption marker. */
  text: string;
  /** Extra text the exemption marker may live in (a whole YAML step). */
  markerScope: string;
}

/** Walk one `vp run …` argv: is it package-qualified, and which rules does it break? */
export interface RunVerdict {
  /** The invocation addresses a package (a `pkg#task` specifier or a filter). */
  qualified: boolean;
  violations: Violation[];
}
