/**
 * Build-time advisory diagnostics for setup-time reactive snapshots (B2-03).
 *
 * Function components run setup once per instance: an ordinary local such as
 * `const noError = props.error === ''` or `const doubled = count.value * 2`
 * captures the setup-time value and never re-evaluates when that prop or
 * signal updates. Reading such a local only during setup (`signal(initial)`)
 * or inside a handler (`onClick`) is intentional; reading it in a tracked JSX
 * or `computed` slot (`inline`, `derived`, `per-entry`) silently renders the
 * initial SSR value and stops updating on the client.
 *
 * This pass runs strictly at compile time over the finished function model and
 * emits one `OEC9045` warning per snapshot local that reaches a tracked slot.
 */

import { CODES } from './compiler-diagnostics.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import type { FunctionModelComponent, FunctionModelModule } from './function-model.ts';
import {
  bindingKey,
  REACTIVE_KINDS,
  TRACKED_MODES,
  type ResolvedBinding,
  type ResolvedModule,
  type ResolvedRead,
} from './scope-resolution-contract.ts';

function reactiveSourceLabel(read: ResolvedRead): string {
  if (read.value === 'prop') {
    if (read.propMembers && read.propMembers.length === 1) {
      const member = read.propMembers[0]!;
      return read.name === member ? member : `${read.name}.${member}`;
    }
    return read.name;
  }
  return read.name;
}

function localBindingForResource(
  bindings: readonly ResolvedBinding[],
  name: string,
  start: number,
  end: number,
): ResolvedBinding | undefined {
  return bindings.find(
    (binding) =>
      binding.origin.form === 'local' &&
      binding.id.name === name &&
      binding.declarationSpan.start >= start &&
      binding.declarationSpan.end <= end,
  );
}

interface SnapshotLocal {
  readonly key: string;
  readonly name: string;
  readonly source: string;
  readonly span: FunctionModelComponent['resources'][number]['span'];
}

function collectSnapshotLocals(
  module: FunctionModelModule,
  resolved: ResolvedModule,
): ReadonlyMap<string, SnapshotLocal> {
  const snapshots = new Map<string, SnapshotLocal>();
  for (const component of module.components) {
    for (const resource of component.resources) {
      if (
        resource.kind !== 'local' ||
        resource.componentChoice === true ||
        resource.recipeId !== null ||
        resource.expression === null
      ) {
        continue;
      }
      const record = module.expressions.get(resource.expression.id);
      if (
        record === undefined ||
        record.declarationForm === 'function' ||
        record.inlineArrow === true ||
        record.asyncEvent === true
      ) {
        continue;
      }
      const binding = localBindingForResource(
        resolved.bindings,
        resource.name,
        resource.span.start,
        resource.span.end,
      );
      if (binding === undefined) continue;
      let capturedSource: string | undefined;
      for (const read of record.reads) {
        if (read.capture) continue;
        if (REACTIVE_KINDS.has(read.value)) {
          capturedSource = reactiveSourceLabel(read);
          break;
        }
        const upstream = snapshots.get(bindingKey(read.binding));
        if (upstream !== undefined) {
          capturedSource = upstream.source;
          break;
        }
      }
      if (capturedSource === undefined) continue;
      const key = bindingKey(binding.id);
      snapshots.set(key, {
        key,
        name: resource.name,
        source: capturedSource,
        span: resource.span,
      });
    }
  }
  return snapshots;
}

/**
 * Warn when a setup-time local captures a reactive prop/signal/computed value
 * and is later read in a tracked JSX or `computed` expression.
 */
export function detectReactiveSnapshotWarnings(
  module: FunctionModelModule,
  resolved: ResolvedModule,
): CompilerDiagnostic[] {
  const snapshots = collectSnapshotLocals(module, resolved);
  if (snapshots.size === 0) return [];
  // A local initialized from a factory (e.g. `const model = createQuote(props.price)`)
  // and read through an opaque `.value` member (`model.total.value`) is a
  // reactive store/controller, not a stale scalar snapshot.
  const reactiveControllers = new Set<string>();
  for (const record of module.expressions.expressions) {
    if (!TRACKED_MODES.has(record.mode) || record.runtimeSignalReads?.opaqueMember !== true) {
      continue;
    }
    for (const read of record.reads) {
      const key = bindingKey(read.binding);
      if (snapshots.has(key)) reactiveControllers.add(key);
    }
  }
  const warned = new Set<string>();
  const warnings: CompilerDiagnostic[] = [];
  for (const record of module.expressions.expressions) {
    if (!TRACKED_MODES.has(record.mode)) continue;
    for (const read of record.reads) {
      const key = bindingKey(read.binding);
      if (warned.has(key) || reactiveControllers.has(key)) continue;
      const snapshot = snapshots.get(key);
      if (snapshot === undefined) continue;
      warned.add(key);
      warnings.push({
        code: CODES.snapshot,
        severity: 'warning',
        message:
          `local '${snapshot.name}' captures '${snapshot.source}' once at setup and will not ` +
          `update in JSX; read '${snapshot.source}' directly in JSX or wrap it in ` +
          'computed(() => ...)',
        file: snapshot.span.file,
        line: snapshot.span.line,
        character: snapshot.span.column,
        start: snapshot.span.start,
        end: snapshot.span.end,
      });
    }
  }
  return warnings;
}
