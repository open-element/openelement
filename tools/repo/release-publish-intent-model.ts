/**
 * release-publish-intent-model.ts — the workflow vocabulary and guard evaluator
 * of the explicit-release-intent harness (tools/repo/check-release-publish-intent.ts).
 *
 * It owns the YAML document shapes read from .github/workflows/, the
 * deliberately narrow GitHub-expression evaluator the release guards are
 * allowed to use, and the job/step lookup helpers. The scenario matrix and the
 * extracted-shell-step execution live in their own modules; this module is the
 * read-only model they share.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

export const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
export const DEFAULT_RELEASE_WORKFLOW = join(repoRoot, '.github/workflows/autoflow-release.yml');
export const DEFAULT_CI_WORKFLOW = join(repoRoot, '.github/workflows/autoflow-ci.yml');
export const WORKFLOWS_DIR = join(repoRoot, '.github/workflows');

export type Expectation = 'DENY' | 'ELIGIBLE' | 'REPOINT_ONLY' | 'NONE';

export interface ScenarioOutcome {
  id: string;
  expectation: Expectation;
  observed: string;
  ok: boolean;
  detail: string;
}

export interface StepDoc {
  name?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  uses?: string;
  with?: Record<string, unknown>;
  'continue-on-error'?: boolean;
}

export interface JobDoc {
  name?: unknown;
  needs?: string | string[];
  if?: string;
  steps?: StepDoc[];
  uses?: string;
  environment?: string;
  permissions?: Record<string, string>;
  strategy?: { matrix?: unknown };
}

export interface WorkflowDoc {
  on?: Record<string, unknown>;
  jobs?: Record<string, JobDoc>;
}

// ---------------------------------------------------------------------------
// Guard-condition evaluator (scoped to the operators the workflow guards use)
// ---------------------------------------------------------------------------

export type ConditionValue = string | boolean;
export type ConditionContext = Record<string, ConditionValue>;

export class UnsupportedConditionError extends Error {}

function truthy(value: ConditionValue): boolean {
  return typeof value === 'boolean' ? value : value !== '' && value !== 'false';
}

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_.-]/u.test(ch);
}

/** Evaluate a workflow `if:` expression; unsupported syntax throws. */
export function evaluateCondition(expression: string, context: ConditionContext): boolean {
  let pos = 0;
  const error = (message: string): never => {
    throw new UnsupportedConditionError(`unsupported condition "${expression}": ${message}`);
  };
  const skip = (): void => {
    while (pos < expression.length && /\s/u.test(expression[pos]!)) pos += 1;
  };
  const parseAtom = (): ConditionValue => {
    skip();
    const ch = expression[pos];
    if (ch === undefined) error('unexpected end of expression');
    if (ch === "'") {
      const end = expression.indexOf("'", pos + 1);
      if (end < 0) error('unterminated string literal');
      const value = expression.slice(pos + 1, end);
      pos = end + 1;
      return value;
    }
    if (ch === '!') {
      pos += 1;
      return !truthy(parseAtom());
    }
    let end = pos;
    while (end < expression.length && isIdentChar(expression[end]!)) end += 1;
    if (end === pos) error(`unexpected character '${ch}'`);
    const name = expression.slice(pos, end);
    pos = end;
    if (name === 'always') {
      skip();
      if (expression[pos] === '(') {
        pos += 1;
        skip();
        if (expression[pos] !== ')') error('always() takes no arguments');
        pos += 1;
      }
      return true;
    }
    if (name === 'true') return true;
    if (name === 'false') return false;
    const value = context[name];
    if (value === undefined) error(`no scenario value for "${name}" (fail closed)`);
    return value;
  };
  const parseOperand = (): ConditionValue => {
    skip();
    if (expression[pos] === '(') {
      pos += 1;
      const value = parseOr();
      skip();
      if (expression[pos] !== ')') error('missing closing parenthesis');
      pos += 1;
      return value;
    }
    return parseAtom();
  };
  const parseComparison = (): boolean => {
    const left = parseOperand();
    skip();
    for (const operator of ['==', '!='] as const) {
      if (!expression.startsWith(operator, pos)) continue;
      pos += operator.length;
      const right = parseAtom();
      const same = left === right;
      return operator === '==' ? same : !same;
    }
    return truthy(left);
  };
  const parseAnd = (): boolean => {
    let value = parseComparison();
    skip();
    while (expression.startsWith('&&', pos)) {
      pos += 2;
      const right = parseComparison();
      value = value && right;
      skip();
    }
    return value;
  };
  const parseOr = (): boolean => {
    let value = parseAnd();
    skip();
    while (expression.startsWith('||', pos)) {
      pos += 2;
      const right = parseAnd();
      value = value || right;
      skip();
    }
    return value;
  };
  const result = parseOr();
  skip();
  if (pos !== expression.length) error(`trailing input at offset ${pos}`);
  return typeof result === 'boolean' ? result : truthy(result);
}

export function needsOf(job: JobDoc): string[] {
  if (job.needs === undefined) return [];
  return Array.isArray(job.needs) ? job.needs : [job.needs];
}

/**
 * GitHub job gating: a job whose needed job did not conclude success is
 * skipped unless its `if:` uses a status function (`always()` here) — the
 * pre-Q-Release `result == 'skipped'` bypass relied on `always()` and must
 * never be reintroduced.
 */
export function evaluateJob(job: JobDoc, context: ConditionContext): boolean {
  const expression = job.if;
  const usesStatusFunction = expression !== undefined && /always\s*\(/u.test(expression);
  if (!usesStatusFunction) {
    for (const need of needsOf(job)) {
      if (context[`needs.${need}.result`] !== 'success') return false;
    }
  }
  if (expression === undefined) return true;
  return evaluateCondition(expression, context);
}

// ---------------------------------------------------------------------------
// Workflow loading helpers
// ---------------------------------------------------------------------------

export function readText(path: string): string {
  return readFileSync(path, 'utf8');
}

export function loadWorkflow(path: string): { text: string; doc: WorkflowDoc } {
  const text = readText(path);
  const parsed: unknown = parseYaml(text);
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error(`harness: ${path} is not a YAML mapping`);
  }
  return { text, doc: parsed as WorkflowDoc };
}

export function jobOf(doc: WorkflowDoc, name: string): JobDoc {
  const job = doc.jobs?.[name];
  if (!job) throw new Error(`harness: job "${name}" not found (fail closed)`);
  return job;
}

export function stepOf(job: JobDoc, nameFragment: string): StepDoc {
  const step = (job.steps ?? []).find((candidate) => (candidate.name ?? '').includes(nameFragment));
  if (!step?.run) throw new Error(`harness: run step containing "${nameFragment}" not found`);
  return step;
}
