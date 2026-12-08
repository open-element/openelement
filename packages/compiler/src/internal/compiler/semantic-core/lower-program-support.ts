/**
 * The server-component lowering's shared leaves: the per-component bindings
 * fact, the Part-Program part input union, the when-branch/await refusal
 * sentences and the JSX text/identifier predicates.
 *
 * Split out of `lower-program.ts` (Alpha18 bigpass-l2); every declaration below
 * is the original file's text, moved verbatim (only the shared declarations
 * gained the export keyword).
 */
import ts from 'typescript';
import type {
  ConditionOperator,
  ProgramCondition,
  ProgramTreeNode,
} from '@openelement/protocol/part-program';
import { literalValue, primitiveText, unwrapServerExpression } from './analyze-module.ts';

/** Props and composition facts for one server function component. */
export interface ServerComponentBindings {
  /** The component function's single parameter (fixed `props` by admission). */
  readonly parameter: string;
  /** Ordinary const bindings visible at this server return site. */
  readonly localBindings?: ReadonlySet<string>;
  /** Project proof for ordinary nested props reads at an escaped text sink. */
  readonly projectText?: (expression: ts.Expression) => boolean;
  /** The exact same-file declaration of an admitted server component. */
  readonly projectComponent?: (tag: ts.JsxTagNameExpression) => string | undefined;
  /** JSX identifier tag → the local binding the generated call targets. */
  readonly components: ReadonlyMap<string, string>;
  /** Custom-element host tags the build admitted as compiled components (`__ssr`). */
  readonly compiledTags: ReadonlySet<string>;
  /**
   * Imported server function components whose declaration is `async`.
   * An async parent awaits the direct call; a synchronous parent is refused.
   */
  readonly asyncComponents: ReadonlySet<string>;
  /** This component is itself an async function or async arrow. */
  readonly asyncFunction: boolean;
  /**
   * Props fields whose annotation is `Promise<...>` (M14-2, "a Promise is not
   * a normal child"). Reading one at a text or attribute sink would stringify
   * the pending thenable, so the read is refused; `{await props.<field>}` is
   * the sanctioned spelling and never passes through that guard. Only the
   * `Promise<...>` annotation is recognised — this is not a type checker.
   */
  readonly promiseFields: ReadonlySet<string>;
}

/**
 * One lexical value read at a return site. Restrict member interpolation to
 * access paths rooted at a visible const; calls keep the existing grammar.
 */
export function serverLocalRoot(
  expression: ts.Expression,
  locals: ReadonlySet<string> | undefined,
): string | null {
  if (locals === undefined || locals.size === 0) return null;
  let root = unwrapServerExpression(expression);
  while (ts.isPropertyAccessExpression(root)) root = unwrapServerExpression(root.expression);
  return ts.isIdentifier(root) && locals.has(root.text) ? root.text : null;
}

/** Distributive input union for addPart (Omit<union> collapses; do not use). */
export type ProgramPartInput =
  | { k: 'text'; signal: string }
  | { k: 'prop'; signal: string; name: string; path: number[] }
  | { k: 'attr'; signal: string; name: string; path: number[] }
  | { k: 'bool'; signal: string; name: string; path: number[] }
  | { k: 'class'; signal: string; path: number[] }
  | { k: 'style'; signal: string; path: number[] }
  | { k: 'html'; signal: string; path: number[] }
  | {
      k: 'when';
      signal: string;
      test: ProgramCondition;
      on: ProgramTreeNode[];
      off: ProgramTreeNode[];
    }
  | { k: 'each'; signal: string; key: string; field?: string; item: ProgramTreeNode[] };

/**
 * The one boundary sentence every when-branch rejection names (alpha15):
 * a branch element admits `this.<property>` attribute sinks, but event
 * handlers, refs and inline conditional classes stay outside blocks — a
 * branch has no anchor of its own, so only attribute-bound state is
 * representable inside it.
 */
export const BRANCH_BOUNDARY =
  'Block branches admit attribute bindings; events and refs stay outside blocks';

/**
 * The stable M14 full-await head sentence (D9 ruling, 2026-11-13): which
 * component admits an await and which two positions do. Every refusal appends
 * exactly one {@link SERVER_AWAIT_POSITION} clause below, so the author reads
 * the boundary they actually met — and the nearest lawful spelling for it —
 * instead of one paragraph listing positions they are not in. The diagnostic
 * code stays OEC9032 for every refusal: this is a message contract, not an
 * admission change.
 */
export const SERVER_AWAIT_HEAD =
  'this full-await slice admits await only inside an async server function component, and only as a text child or a nested server-component prop: await load(), await load(<literal or props.field>), or await props.field';

/** The authored position (or operand shape) an await was refused in. */
export type ServerAwaitPosition =
  | 'attribute'
  | 'condition'
  | 'listItem'
  | 'staticBranch'
  | 'componentProp'
  | 'operand'
  | 'reservedCallee';

/**
 * One clause per refused position: the position named, then the nearest
 * lawful spelling today. No clause promises a future position — the admitted
 * set is the two positions in {@link SERVER_AWAIT_HEAD}, and stays there.
 */
export const SERVER_AWAIT_POSITION: Readonly<Record<ServerAwaitPosition, string>> = {
  attribute:
    'the refused position is an attribute value (including a custom-element host prop); await the value into a nested server-component prop, or await it in a text child',
  condition:
    'the refused position is a condition test; await the value into a nested server-component prop and branch in a sync child component, or await it in a text child first',
  listItem:
    'the refused position is a list item or mapper body; await the whole list into a nested server-component prop and map it in a sync child component',
  staticBranch:
    'the refused position is a static branch; await the value into a nested server-component prop, or move the branch into a sync child component',
  componentProp:
    'the refused position is inside a nested server-component prop, and a prop admits one leading await as its whole value; await the value in its own prop first',
  operand:
    'the refused shape is the awaited operand or a larger expression; the await must be the whole child and its operand must be await load(), await load(<literal or props.field>), or await props.field',
  reservedCallee:
    'the refused shape is a reserved callee; that callee belongs to the generated constructor module — await the authored function instead',
};

/** The one full-await refusal sentence for one refused position. */
export function serverAwaitRefusal(position: ServerAwaitPosition): string {
  return `${SERVER_AWAIT_HEAD} — ${SERVER_AWAIT_POSITION[position]}`;
}

/** The M14-2 defect sentence: a `Promise<...>`-annotated prop read at a sink. */
export function promiseSinkRefusal(read: string, position: 'child' | 'attribute'): string {
  const spelling =
    position === 'child'
      ? `await it first: {await ${read}}`
      : `await it into a nested server-component prop (<Child value={await ${read}} />), or render it as a text child`;
  return (
    `a Promise is not a normal ${position === 'child' ? 'child' : 'attribute value'} — ${read} is ` +
    'annotated Promise<...>, so this read would stringify the pending value ("[object Promise]"); ' +
    spelling
  );
}

/**
 * The ONE server-lane refusal for a client-only event-handler attribute. The
 * intrinsic-element, component-prop and list-item positions all carry the
 * identical sentence (only the authored name changes), so it is spelled once
 * here — the shared leaves of the lowering own the refusal vocabulary.
 */
export function serverEventHandlerRefusal(name: string): string {
  return (
    'event handlers are a client-only construct — a server function component renders ' +
    `static HTML and may not carry ${name}; interactivity belongs to an @element island ` +
    '(a compiled component), not to server markup'
  );
}

export function isIdentifier(value: string): boolean {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(value);
}

/**
 * Token→operator map for when-Block conditions (#1372). Only strict
 * equality tokens are admitted; `==`/`!=` fail closed with OEC9013 so the
 * coercion difference cannot ride in unnoticed.
 */
export const CONDITION_TOKEN_OPS: Partial<Record<ts.SyntaxKind, ConditionOperator>> = {
  [ts.SyntaxKind.GreaterThanToken]: 'greater-than',
  [ts.SyntaxKind.GreaterThanEqualsToken]: 'greater-or-equal',
  [ts.SyntaxKind.LessThanToken]: 'less-than',
  [ts.SyntaxKind.LessThanEqualsToken]: 'less-or-equal',
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: 'equals',
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: 'not-equals',
};

/**
 * React-contract JSX text cleaning (owner ruling 2026-10-02): the facebook/jsx
 * whitespace rules exactly as the React toolchain implements them (Babel's
 * `cleanJSXElementLiteralChild`, TypeScript's JSX transformer). Applied per
 * JSXText node, three rules fall out:
 *   R1 (node boundaries) — a leading/trailing whitespace run touching a
 *     newline is stripped; a whitespace-only node containing a newline cleans
 *     to '' (the caller drops it);
 *   R2 (node interior) — a whitespace run containing a newline folds to a
 *     single space; a run of spaces/tabs not touching a newline is preserved
 *     verbatim;
 *   R3 (between elements) — a sibling-delimiting whitespace run with a
 *     newline cleans to '' (removed); a run without a newline survives
 *     verbatim (the one-space form oxfmt/Prettier emit between inline
 *     siblings renders as a single space).
 * This makes React-family formatters (oxfmt included) safe on OE JSX: the
 * multiline layout they produce serializes identically to the inline layout
 * under React semantics (`40⏎<span>4</span>` renders `404`, not `40 4`).
 *
 * The input must be the parser's canonical `JsxText.text` — NOT
 * `getText(sourceFile)`, which drops the leading whitespace of a run abutting
 * a tag (node pos vs start gap) and would silently narrow the run before the
 * rules apply. The TypeScript JSX transformer cleans this same value.
 */
export function cleanJsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  let lastNonEmptyLine = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/[^ \t]/.test(lines[i])) lastNonEmptyLine = i;
  }
  let text = '';
  for (let i = 0; i < lines.length; i++) {
    const isFirstLine = i === 0;
    const isLastLine = i === lines.length - 1;
    const isLastNonEmptyLine = i === lastNonEmptyLine;
    let line = lines[i].replace(/\t/g, ' ');
    if (!isFirstLine) line = line.replace(/^ +/, '');
    if (!isLastLine) line = line.replace(/ +$/, '');
    if (line) {
      if (!isLastNonEmptyLine) line += ' ';
      text += line;
    }
  }
  return text;
}

/** Meaningful under the same React contract the emission applies. */
export function hasMeaningfulJsxChild(child: ts.JsxChild): boolean {
  if (ts.isJsxText(child)) return cleanJsxText(child.text).length > 0;
  if (ts.isJsxExpression(child)) {
    if (!child.expression) return false;
    const literal = literalValue(child.expression);
    if (literal !== undefined) return primitiveText(literal) !== '';
  }
  return true;
}
