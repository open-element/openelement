import {
  RUNTIME_CLAIM_RECOVERED_CODE,
  RUNTIME_CLAIM_RECOVERY_FAILED_CODE,
  RUNTIME_MESSAGES_ENABLED,
} from '@openelement/protocol/errors';
import { CLAIM_REHEARSAL_PROPERTY, STATIC_STYLES_MARKER } from '@openelement/protocol/part-program';
import { reportRuntimeErrorEvent } from '../../core/errors.ts';
import type { ScopeCore } from '../scope-core.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import type { Projection } from '../runtime/recipe.ts';
import type { GeneratedElementRecoveryFeature } from './shell-state.ts';

type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function asciiLower(value: string): string {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 65 && code <= 90) return value.replace(/[A-Z]+/g, (part) => part.toLowerCase());
  }
  return value;
}

function isMarkedStyleDeliveryNode(node: Node | null): boolean {
  if (node === null || node.nodeType !== 1) return false;
  const element = node as Element;
  if (!element.hasAttribute(STATIC_STYLES_MARKER)) return false;
  return (
    element.nodeName === 'STYLE' ||
    (element.nodeName === 'LINK' && element.getAttribute('rel') === 'stylesheet')
  );
}

export const CLAIM_RECOVERY_CODES: Readonly<Record<'RECOVERED' | 'RECOVERY_FAILED', string>> = {
  RECOVERED: RUNTIME_CLAIM_RECOVERED_CODE,
  RECOVERY_FAILED: RUNTIME_CLAIM_RECOVERY_FAILED_CODE,
};

export interface ClaimRecoveryLedger {
  readonly abortInstancePass: (owner: LifetimeScope) => void;
}

export interface GeneratedClaimRecoveryRequest {
  readonly owner: LifetimeScope;
  readonly instance: LifetimeScope | null;
  readonly ledger: ClaimRecoveryLedger | undefined;
  readonly expectedTag: string;
  /** Claim an existing region against a root (the live root or a staging clone). */
  readonly claim: (
    owner: LifetimeScope,
    root: HTMLElement | ShadowRoot,
  ) => Projection<Record<string, unknown>>;
  /** Mount a fresh region into a root; used by the host-remount fallback. */
  readonly mount: (
    owner: LifetimeScope,
    root: HTMLElement | ShadowRoot,
  ) => Projection<Record<string, unknown>>;
}

interface Draft {
  readonly tag: string;
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly checked?: boolean;
  readonly focused: boolean;
  readonly start?: number | null;
  readonly end?: number | null;
  readonly direction?: 'forward' | 'backward' | 'none' | null;
  readonly selected?: readonly number[];
}

const MAX_LOCAL_CANDIDATES = 16;

function activeElementIn(root: HTMLElement | ShadowRoot): Element | null {
  return root.nodeType === 11
    ? (root as ShadowRoot).activeElement
    : root.ownerDocument.activeElement;
}

function captureDrafts(root: HTMLElement | ShadowRoot): Draft[] {
  const active = activeElementIn(root);
  return [...root.querySelectorAll<Control>('input,textarea,select')].map((control) => {
    const text = control as HTMLInputElement | HTMLTextAreaElement;
    return {
      tag: control.tagName,
      id: control.id,
      name: control.name,
      value: control.value,
      focused: active === control,
      ...('checked' in control ? { checked: control.checked } : {}),
      ...('selectionStart' in text
        ? {
            start: text.selectionStart,
            end: text.selectionEnd,
            direction: text.selectionDirection,
          }
        : {}),
      ...('selectedOptions' in control
        ? {
            selected: [...control.options].flatMap((option, index) =>
              option.selected ? [index] : [],
            ),
          }
        : {}),
    };
  });
}

function restoreDrafts(root: HTMLElement | ShadowRoot, drafts: readonly Draft[]): void {
  const remaining = [...root.querySelectorAll<Control>('input,textarea,select')];
  for (const draft of drafts) {
    const index = remaining.findIndex(
      (control) =>
        control.tagName === draft.tag &&
        (draft.id ? control.id === draft.id : control.name === draft.name),
    );
    if (index < 0) continue;
    const [control] = remaining.splice(index, 1);
    try {
      if (!('type' in control) || control.type !== 'file') control.value = draft.value;
      if ('checked' in control && draft.checked !== undefined) control.checked = draft.checked;
      if ('selectedOptions' in control && draft.selected) {
        for (let i = 0; i < control.options.length; i += 1) {
          control.options[i]!.selected = draft.selected.includes(i);
        }
      }
      if (draft.focused) {
        control.focus({ preventScroll: true });
        if ('setSelectionRange' in control && draft.start != null && draft.end != null) {
          control.setSelectionRange(draft.start, draft.end, draft.direction ?? undefined);
        }
      }
    } catch {
      // A changed control type may no longer support the previous selection.
    }
  }
}

function abortLedgerPass(
  ledger: ClaimRecoveryLedger | undefined,
  instance: LifetimeScope | null,
): void {
  if (ledger === undefined || instance === null) return;
  try {
    ledger.abortInstancePass(instance);
  } catch {
    // Ledger pass rollback must never mask the claim or recovery error.
  }
}

function disposeScope(scope: LifetimeScope | ScopeCore): void {
  try {
    scope.dispose(true);
  } catch {
    // Every cleanup on the scope was already attempted by dispose.
  }
}

function childIndex(parent: Node, target: Node): number {
  let index = 0;
  for (let child = parent.firstChild; child !== null; child = child.nextSibling) {
    if (child === target) return index;
    index += 1;
  }
  return -1;
}

function nodePathOf(root: Node, node: Node): number[] {
  const path: number[] = [];
  let current: Node | null = node;
  while (current !== null && current !== root) {
    const parent: Node | null = current.parentNode;
    if (parent === null) return [];
    path.unshift(childIndex(parent, current));
    current = parent;
  }
  return path;
}

function resolveNodePath(root: Node, path: readonly number[]): Node | null {
  let current: Node | null = root;
  for (const index of path) {
    if (current === null || index < 0) return null;
    let child: Node | null = current.firstChild;
    for (let i = 0; i < index && child !== null; i += 1) child = child.nextSibling;
    current = child;
  }
  return current;
}

function createStagingRoot(root: HTMLElement | ShadowRoot, snapshot: readonly Node[]): HTMLElement {
  const doc = root.ownerDocument;
  // Always a plain HTML container: constructing the light-root custom
  // element's own tag here would create a second live CE instance and run its
  // constructor/upgrade side effects during recovery validation.
  const staging = doc.createElement('div');
  for (const node of snapshot) staging.appendChild(node.cloneNode(true));
  markRehearsalTree(staging);
  return staging;
}

/** Non-enumerable marker consumed by emitted claim bodies to stay pure. */
function markRehearsal(target: object): void {
  Object.defineProperty(target, CLAIM_REHEARSAL_PROPERTY, {
    configurable: true,
    enumerable: false,
    value: true,
  });
}

function unmarkRehearsal(target: object): void {
  Reflect.deleteProperty(target, CLAIM_REHEARSAL_PROPERTY);
}

function markRehearsalTree(root: Element): void {
  markRehearsal(root);
  for (const element of root.querySelectorAll('*')) markRehearsal(element);
}

function localCandidatePaths(staging: HTMLElement, expectedTag: string): number[][] {
  const target = asciiLower(expectedTag);
  const paths: number[][] = [];
  for (const element of staging.querySelectorAll('*')) {
    const next = element.nextElementSibling;
    if (next !== null && asciiLower(next.localName) === target) {
      paths.push(nodePathOf(staging, element));
      if (paths.length >= MAX_LOCAL_CANDIDATES) break;
    }
  }
  return paths;
}

function rehearseLocalCandidate(
  staging: HTMLElement,
  request: GeneratedClaimRecoveryRequest,
): boolean {
  abortLedgerPass(request.ledger, request.instance);
  const rehearsalOwner = request.owner.child();
  const instance = request.instance;
  markRehearsal(rehearsalOwner);
  if (instance !== null) markRehearsal(instance);
  let rehearsed = false;
  try {
    request.claim(rehearsalOwner, staging);
    rehearsed = true;
  } catch {
    rehearsed = false;
  } finally {
    if (instance !== null) unmarkRehearsal(instance);
    unmarkRehearsal(rehearsalOwner);
    abortLedgerPass(request.ledger, request.instance);
    disposeScope(rehearsalOwner);
    abortLedgerPass(request.ledger, request.instance);
  }
  return rehearsed;
}

function tryLocalRecovery(
  root: HTMLElement | ShadowRoot,
  request: GeneratedClaimRecoveryRequest,
  snapshot: readonly Node[],
  drafts: readonly Draft[],
  onRecovered: () => void,
): Projection<Record<string, unknown>> | null {
  if (snapshot.length === 0 || request.expectedTag === '') return null;
  const paths = localCandidatePaths(createStagingRoot(root, snapshot), request.expectedTag);
  const expected = asciiLower(request.expectedTag);
  for (const path of paths) {
    const staging = createStagingRoot(root, snapshot);
    const candidate = resolveNodePath(staging, path);
    if (candidate === null || candidate.parentNode === null) continue;
    candidate.parentNode.removeChild(candidate);
    if (!rehearseLocalCandidate(staging, request)) continue;

    const liveNode = resolveNodePath(root, path);
    if (
      liveNode === null ||
      liveNode.nodeType !== 1 ||
      liveNode.parentNode === null ||
      (liveNode as Element).nextElementSibling === null ||
      asciiLower((liveNode as Element).nextElementSibling!.localName) !== expected
    ) {
      continue;
    }
    liveNode.parentNode.removeChild(liveNode);
    abortLedgerPass(request.ledger, request.instance);
    try {
      const projection = request.claim(request.owner, root);
      restoreDrafts(root, drafts);
      onRecovered();
      return projection;
    } catch {
      abortLedgerPass(request.ledger, request.instance);
      return null;
    }
  }
  return null;
}

/**
 * Keep the borrowed component stylesheet delivery nodes across a remount:
 * the canonical marked external `<link>` / inline `<style data-oe-static-styles>`
 * forms (the same predicate the claim prefix walk consumes) plus ordinary
 * stylesheet links. Everything else is generated content the remount replaces.
 */
function isPreservedStyleNode(child: Node): boolean {
  if (child.nodeType !== 1) return false;
  return isMarkedStyleDeliveryNode(child) || (child as Element).matches('link[rel="stylesheet"]');
}

function clearNonStyleChildren(root: HTMLElement | ShadowRoot): void {
  for (let child = root.firstChild; child !== null;) {
    const next = child.nextSibling;
    if (!isPreservedStyleNode(child)) root.removeChild(child);
    child = next;
  }
}

function reportRecovered(cause: unknown, mode: 'local' | 'remount', originalMessage: string): void {
  reportRuntimeErrorEvent({
    code: CLAIM_RECOVERY_CODES.RECOVERED,
    phase: 'claim',
    message: RUNTIME_MESSAGES_ENABLED
      ? `Hydration claim recovered via ${mode === 'local' ? 'local subtree repair' : 'host remount'}: ${originalMessage}`
      : 'Hydration claim recovered.',
    cause,
    recoverable: true,
  });
}

function reportRecoveryFailed(cause: unknown, remountError: unknown): void {
  const detail = remountError instanceof Error ? remountError.message : String(remountError);
  reportRuntimeErrorEvent({
    code: CLAIM_RECOVERY_CODES.RECOVERY_FAILED,
    phase: 'claim',
    message: RUNTIME_MESSAGES_ENABLED
      ? `Hydration claim and recovery remount failed: ${detail}`
      : 'Hydration claim recovery failed.',
    cause: remountError ?? cause,
    recoverable: false,
  });
}

/**
 * Recover an initial SSR host claim failure: clean attempt resources and ledger
 * state first, prefer local subtree repair on a rehearsed candidate removal,
 * remount the host with draft/focus/selection preservation only when local repair
 * cannot claim, and restore clean cloned snapshots if remount also fails.
 *
 * `root` is the shell's already-resolved root reference (`state.root`), which is
 * also valid for a closed ShadowRoot (`host.shadowRoot` is never consulted).
 */
export function recoverGeneratedClaim(
  root: HTMLElement | ShadowRoot,
  cause: unknown,
  requestOrOwner: GeneratedClaimRecoveryRequest | ScopeCore,
  instance?: ScopeCore | null,
  project?: (
    owner: ScopeCore,
    target: HTMLElement | ShadowRoot,
    insert: boolean,
  ) => Projection<Record<string, unknown>>,
): Projection<Record<string, unknown>> {
  const originalMessage = cause instanceof Error ? cause.message : String(cause);
  const request: GeneratedClaimRecoveryRequest =
    project === undefined
      ? (requestOrOwner as GeneratedClaimRecoveryRequest)
      : {
          owner: requestOrOwner as LifetimeScope,
          instance: (instance ?? null) as LifetimeScope | null,
          ledger: undefined,
          expectedTag: /expected element '([^']+)' at/.exec(originalMessage)?.[1] ?? '',
          claim: (owner, target) => project(owner, target, false),
          mount: (owner, target) => project(owner, target, true),
        };
  const drafts = captureDrafts(root);
  const snapshot = [...root.childNodes].map((node) => node.cloneNode(true));

  abortLedgerPass(request.ledger, request.instance);
  const local = tryLocalRecovery(root, request, snapshot, drafts, () => {
    reportRecovered(cause, 'local', originalMessage);
  });
  if (local !== null) return local;

  clearNonStyleChildren(root);
  abortLedgerPass(request.ledger, request.instance);
  try {
    const projection = request.mount(request.owner, root);
    restoreDrafts(root, drafts);
    reportRecovered(cause, 'remount', originalMessage);
    return projection;
  } catch (remountError) {
    abortLedgerPass(request.ledger, request.instance);
    try {
      clearNonStyleChildren(root);
      root.replaceChildren(...snapshot.map((node) => node.cloneNode(true)));
      restoreDrafts(root, drafts);
    } catch {
      // Restoring clean clones is best effort; the original coded error still fails closed.
    }
    reportRecoveryFailed(cause, remountError);
    throw cause;
  }
}

/** Runtime feature token for generated elements whose recipe carries a claim. */
export const generatedElementClaimRecovery = {
  recoverClaim: recoverGeneratedClaim,
} as unknown as GeneratedElementRecoveryFeature;
