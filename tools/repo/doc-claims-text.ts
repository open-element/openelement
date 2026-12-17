/**
 * The doc-claims prose/text checks (ADR-0189 split of
 * tools/repo/check-doc-claims.ts): the finding shape, claim-corpus helpers,
 * code-span extraction, engine-evidence handling and the version / subpath /
 * install-command / command rules.
 */

import {
  parseVpRunForm,
  VP_FAIL_IF_NO_MATCH,
  VP_FILTER,
  VP_NO_CACHE,
  vpRunSpecifier,
} from './vp-run-form.ts';
import type { AllowEntry, ClaimRule } from './doc-claims-policy.ts';
import type { Authorities } from './doc-claims-authorities.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Finding + helpers
// ─────────────────────────────────────────────────────────────────────────────

export interface Finding {
  rule: ClaimRule;
  file: string;
  line: number;
  value: string;
  message: string;
}

export interface Corpus {
  authorities: Authorities;
  allowlist: readonly AllowEntry[];
}

export function lineOf(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === '\n') line++;
  return line;
}

function allowed(corpus: Corpus, rule: ClaimRule, value: string, file: string): boolean {
  return corpus.allowlist.some(
    (entry) =>
      entry.rule === rule &&
      entry.value === value &&
      (entry.file === undefined || entry.file === file),
  );
}

export function report(
  findings: Finding[],
  corpus: Corpus,
  rule: ClaimRule,
  file: string,
  text: string,
  index: number,
  value: string,
  message: string,
): void {
  if (allowed(corpus, rule, value, file)) return;
  findings.push({ rule, file, line: lineOf(text, index), value, message });
}

/** Inline `code spans` and fenced line starts, without placeholders. */
export function codeSpans(text: string): Array<{ value: string; index: number }> {
  const out: Array<{ value: string; index: number }> = [];
  for (const match of text.matchAll(/`([^`\n]+)`/g)) {
    out.push({ value: match[1]!.trim(), index: match.index! });
  }
  let fence: string | null = null;
  let offset = 0;
  for (const line of text.split('\n')) {
    const fenceMatch = /^\s*```(\w*)/.exec(line);
    if (fenceMatch) {
      fence = fence === null ? fenceMatch[1]! : null;
      offset += line.length + 1;
      continue;
    }
    if (fence !== null) {
      const trimmed = line.trim();
      if (trimmed !== '' && !trimmed.startsWith('#') && !trimmed.startsWith('//')) {
        out.push({ value: trimmed.replace(/^\$\s+/, ''), index: offset });
      }
    }
    offset += line.length + 1;
  }
  return out;
}

const PLACEHOLDER = /[<>{}$…]|\.\.\./;

/**
 * Engine-version claims: `chromium 147.0.7727.15`, `firefox 148.0.2`,
 * `webkit 26.4`, `Safari 16.4`.
 *
 * A browser build number is not a release version. It names the engine that
 * produced a qualification result, and the exact build IS the evidence: an
 * "engine unchanged" claim, a three-engine pass and a flake attribution all
 * lose their value if the number is rounded, and a value-shaped allowlist entry
 * would let a typo (`firefox 999.999.999`) pass. So this class is exempt BY
 * SHAPE — any engine build number passes, whatever its digits — and BY SCOPE:
 * the exemption holds only in the evidence files that record qualification
 * results (`docs/release/**`).
 * Everywhere else an engine number stays a red unknown-version finding, with a
 * message that names this class and where it belongs. That keeps the rule's
 * default intact: a version literal no manifest can explain must fail unless it
 * is a browser build in an evidence record.
 */
const ENGINE_EVIDENCE_FILES: readonly string[] = [];

/** Whether a file may state engine build numbers as evidence. */
function isEngineEvidenceFile(file: string): boolean {
  return ENGINE_EVIDENCE_FILES.includes(file) || file.startsWith('docs/release/');
}

const ENGINE_PREFIX =
  /(?:^|[^\w-])(firefox|chromium|webkit|chrome|safari|gecko|playwright|edge)[\s:=]{0,2}v?$/i;

/**
 * The engine name immediately preceding the version literal at `index`, or null
 * when the literal is an ordinary version. Reads the same line only, so a
 * sentence that mentions an engine earlier cannot exempt an unrelated number.
 */
function engineVersionContext(text: string, index: number): string | null {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1;
  const match = ENGINE_PREFIX.exec(text.slice(lineStart, index));
  return match ? match[1]! : null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Rules
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 1. Version literals must be a version the tree or the registry actually has —
 * except an engine build number inside an evidence record (see
 * {@link ENGINE_EVIDENCE_FILES}).
 */
export function checkVersions(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  const pattern = /(?<![\w.])v?(\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?)(?![\w])(?!\.\d)/g;
  for (const [file, text] of files) {
    for (const match of text.matchAll(pattern)) {
      const version = match[1]!;
      if (corpus.authorities.versions.has(version)) continue;
      if (
        allowed(corpus, 'version', version, file) ||
        allowed(corpus, 'version', `v${version}`, file)
      ) {
        continue;
      }
      const engine = engineVersionContext(text, match.index!);
      if (engine !== null) {
        // The claim is an engine build number: exempt in an evidence record,
        // still red anywhere else (the default the rule exists to keep).
        if (isEngineEvidenceFile(file)) continue;
        findings.push({
          rule: 'version',
          file,
          line: lineOf(text, match.index!),
          value: version,
          message:
            `names the engine build "${engine} ${version}". An engine build number is evidence-class: ` +
            `state it in ${ENGINE_EVIDENCE_FILES.join(' or ')} / docs/release/** (where the exact build is the record), ` +
            'or drop the number — a version literal here must match a tree version, a dependency pin, or the registry',
        });
        continue;
      }
      findings.push({
        rule: 'version',
        file,
        line: lineOf(text, match.index!),
        value: version,
        message:
          `names version ${version}, which is not a tree version, a dependency pin, or a registry version. ` +
          `Known: ${[...corpus.authorities.versions].sort().join(', ')}`,
      });
    }
  }
  return findings;
}

/** 2. `@openelement/<pkg>/<subpath>` must exist in that package's `exports`. */
export function checkSubpaths(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  const pattern = /@openelement\/([a-z][a-z0-9-]*)\/([A-Za-z0-9._/-]+)/g;
  for (const [file, text] of files) {
    for (const match of text.matchAll(pattern)) {
      const packageName = `@openelement/${match[1]!}`;
      const subpath = `./${match[2]!.replace(/[.,;:)]+$/, '')}`;
      const known = corpus.authorities.exportsByPackage.get(packageName);
      if (!known) {
        report(
          findings,
          corpus,
          'subpath',
          file,
          text,
          match.index!,
          `${packageName}/${match[2]}`,
          `names ${packageName}, which is not a published package in this workspace`,
        );
        continue;
      }
      if (known.has(subpath) || known.has(subpath.replace(/\/$/, ''))) continue;
      report(
        findings,
        corpus,
        'subpath',
        file,
        text,
        match.index!,
        `${packageName}${subpath.slice(1)}`,
        `${packageName} has no \`${subpath}\` export. Known: ${[...known].sort().join(', ')}`,
      );
    }
  }
  return findings;
}

/** 3a. Every documented install command must keep the canonical shape. */
export function checkInstallCommands(
  files: Map<string, string>,
  corpus: Corpus,
  canonical: { command: string; shape: (command: string) => string },
): Finding[] {
  const findings: Finding[] = [];
  const pattern = /(?:npm create|npm exec|npx|pnpm dlx)[^\n`]*@openelement[^\n`]*/g;
  for (const [file, text] of files) {
    for (const match of text.matchAll(pattern)) {
      const command = match[0]!.trim();
      if (PLACEHOLDER.test(command.replace(/<name>|<project-name>|<version>|<pkg>|<tag>/g, '')))
        continue;
      if (canonical.shape(command) === canonical.shape(canonical.command)) continue;
      report(
        findings,
        corpus,
        'install-command',
        file,
        text,
        match.index!,
        command,
        `documents an install command whose shape differs from the create CLI's "${canonical.command}"`,
      );
    }
  }
  return findings;
}

const TASK_TOKEN = /^[A-Za-z@][\w@./:-]*$/;

/**
 * 3b. `vp run`/`pnpm run`/`npm run` tasks, and the router bin's subcommands.
 *
 * The task universe is every script the workspace declares plus the scaffold
 * template's scripts: a doc may legitimately describe a generated project's
 * `dev`/`build` (its scripts are manager-neutral) or a workspace task, and the
 * rule's job is to catch the task that no longer exists anywhere — a renamed or
 * retired command.
 *
 * The `vp run` form is read by the same parser the contract checks use
 * (`tools/repo/vp-run-form.ts`), because the package-qualified executable form
 * is `--filter`-based: `vp run --no-cache --fail-if-no-match --filter <pkg>
 * <task>`. A filter selection must resolve its task in THAT package, and the
 * internal `pkg#task` specifier is a form defect (vp exits 0 without running it
 * when the package does not resolve) rather than a task name to look up.
 */
export function checkCommands(files: Map<string, string>, corpus: Corpus): Finding[] {
  const findings: Finding[] = [];
  const a = corpus.authorities;
  const hasTask = (task: string): boolean => {
    if (a.templateScripts.has(task)) return true;
    for (const scripts of a.scriptsByPackage.values()) if (scripts.has(task)) return true;
    return false;
  };
  const packageHasTask = (packageName: string, task: string): boolean =>
    a.scriptsByPackage.get(packageName)?.has(task) === true;
  const directoryHasTask = (directory: string, task: string): boolean =>
    a.scriptsByDirectory.get(directory.replace(/\/$/, ''))?.has(task) === true;
  const push = (
    file: string,
    text: string,
    index: number,
    rule: 'cli-command' | 'task-command',
    value: string,
    message: string,
  ): void => report(findings, corpus, rule, file, text, index, value, message);

  for (const [file, text] of files) {
    for (const { value, index } of codeSpans(text)) {
      if (PLACEHOLDER.test(value)) continue;
      const words = value.split(/\s+/);
      const head = words[0];

      if (head === 'vp' && words[1] === 'run') {
        const form = parseVpRunForm(words.slice(2));
        const specifier = vpRunSpecifier(form);
        if (specifier !== undefined) {
          push(
            file,
            text,
            index,
            'task-command',
            value,
            `uses the internal gate-step specifier "${specifier}": vp exits 0 without running it ` +
              `when the package does not resolve and ${VP_FAIL_IF_NO_MATCH} is inert on it — ` +
              `write the executable form "vp run ${VP_NO_CACHE} ${VP_FAIL_IF_NO_MATCH} ${VP_FILTER} <pkg> <task>"`,
          );
          continue;
        }
        if (form.filterRequested) {
          if (form.filter === undefined) {
            push(
              file,
              text,
              index,
              'task-command',
              value,
              `selects with ${VP_FILTER} but names no package`,
            );
            continue;
          }
          if (file === 'docs/agent-contract.md' && (!form.noCache || !form.failIfNoMatch)) {
            push(
              file,
              text,
              index,
              'task-command',
              value,
              'workspace gates require --no-cache and --fail-if-no-match',
            );
            continue;
          }
          const packageName = form.filter;
          const task = form.positionals[0];
          if (task === undefined) {
            push(
              file,
              text,
              index,
              'task-command',
              value,
              `selects "${packageName}" with ${VP_FILTER} but names no task`,
            );
            continue;
          }
          const scripts = a.scriptsByPackage.get(packageName);
          if (scripts === undefined) {
            push(
              file,
              text,
              index,
              'task-command',
              value,
              `${VP_FILTER} selects "${packageName}", which is not a workspace package name`,
            );
          } else if (!scripts.has(task)) {
            push(
              file,
              text,
              index,
              'task-command',
              value,
              `runs "${task}" in ${packageName}, which declares no such script. Known: ${[...scripts].sort().join(', ')}`,
            );
          }
          continue;
        }
        const task = form.positionals.find((word) => TASK_TOKEN.test(word));
        if (task === undefined) continue;
        if (
          file === 'docs/agent-contract.md'
            ? !a.scriptsByPackage.get('root')?.has(task)
            : !hasTask(task)
        ) {
          push(
            file,
            text,
            index,
            'task-command',
            value,
            `runs "${task}", which is not a script in this workspace`,
          );
        }
        continue;
      }

      if (head === 'pnpm') {
        const rest = words.slice(1);
        let directory: string | null = null;
        let packageName: string | null = null;
        let cursor = 0;
        while (cursor < rest.length && rest[cursor]!.startsWith('-')) {
          const flag = rest[cursor]!;
          const argument = rest[cursor + 1] ?? '';
          if (flag === '--dir') {
            directory = argument;
            cursor += 2;
            continue;
          }
          if (flag === '--filter') {
            packageName = argument;
            cursor += 2;
            continue;
          }
          cursor += 1;
        }
        if (['dlx', 'install', 'view', 'exec', 'list'].includes(rest[cursor] ?? '')) continue;
        const task = rest[cursor] === 'run' ? rest[cursor + 1] : rest[cursor];
        if (task === undefined || !TASK_TOKEN.test(task)) continue;
        const known =
          (directory !== null && directoryHasTask(directory, task)) ||
          (packageName !== null && packageHasTask(packageName, task)) ||
          hasTask(task);
        if (!known) {
          push(
            file,
            text,
            index,
            'task-command',
            value,
            `runs "pnpm ${words.slice(1).join(' ')}": "${task}" is not a script anywhere in this workspace`,
          );
        }
        continue;
      }

      if (head === 'npm') {
        const rest = words.slice(1);
        const isRun = rest[0] === 'run';
        const shorthands = new Set(['test', 'start', 'build', 'dev', 'fmt', 'lint', 'typecheck']);
        const task = isRun
          ? rest.slice(1).find((word) => TASK_TOKEN.test(word))
          : rest.find((word) => TASK_TOKEN.test(word) && shorthands.has(word));
        if (task === undefined || (!isRun && !shorthands.has(task))) continue;
        if (!hasTask(task)) {
          push(
            file,
            text,
            index,
            'task-command',
            value,
            `runs "npm ${isRun ? 'run ' : ''}${task}", which is neither a repository script nor a generated-project script`,
          );
        }
        continue;
      }

      if (head === 'oe' || head === 'openelement') {
        const subcommand = words[1];
        if (subcommand === undefined || subcommand.startsWith('-')) continue;
        if (!a.cliSubcommands.has(subcommand)) {
          push(
            file,
            text,
            index,
            'cli-command',
            value,
            `${head} has no "${subcommand}" subcommand. Known: ${[...a.cliSubcommands].sort().join(', ')}`,
          );
        }
        continue;
      }
    }
  }
  return findings;
}
