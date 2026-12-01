/**
 * Shared helpers for the 16b-LC lifecycle artifact-contract suite (Node).
 *
 * Split out of `generated-element.lifecycle.test.ts` (Alpha18 wave 3b): the
 * sidecar/source builders and emitted-function range helpers live here once.
 * Extracted verbatim.
 */

import { expect } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { createGeneratedElementSiteResolver } from '../../../router/src/vite/generated-element-site.ts';

export const ISLANDS_DIR = 'app/islands';

export const siteFor = createGeneratedElementSiteResolver(ISLANDS_DIR);

export function sidecar(properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    "  root: 'light',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

export const SIDECAR = sidecar('seed: { default: 0 }');

export function site(name: string): { file: string; site: GeneratedElementSite } {
  const file = `${ISLANDS_DIR}/${name}.tsx`;
  return { file, site: siteFor(file)! };
}

export function frontModule(source: string, file: string): FunctionModelModule {
  const front = compileFunctionModule(source, file, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(front.diagnostics, front.diagnostics.map((item) => item.message).join('\n')).toEqual([]);
  return front.module!;
}

export function frontModuleWithRoot(
  source: string,
  file: string,
  lifecycleRoot: string,
): FunctionModelModule {
  const front = compileFunctionModule(source, file, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
    lifecycleAdmission: { admission: 'root', root: lifecycleRoot },
  });
  expect(front.diagnostics, front.diagnostics.map((item) => item.message).join('\n')).toEqual([]);
  return front.module!;
}

export function compileIsland(name: string, source: string): string {
  const fact = site(name);
  return compileGeneratedElementIfAdmitted(source, fact.file, { site: fact.site }).code;
}

export function codes(error: unknown): string[] {
  expect(error).toBeInstanceOf(CompiledElementError);
  return (error as CompiledElementError).diagnostics.map((diagnostic) => diagnostic.code);
}

export interface FunctionRange {
  /** 0-based inclusive start line index into the module. */
  readonly start: number;
  /** 0-based inclusive end line index into the module. */
  readonly end: number;
}

export const FUNCTION_HEADER = /^\s*(?:export\s+)?function\s+([\w$]+)\s*\(/;

export function stripQuoted(line: string): string {
  return line
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

export function functionRange(module: string, name: string): FunctionRange {
  const lines = module.split('\n');
  for (let index = 0; index < lines.length; index++) {
    const match = FUNCTION_HEADER.exec(lines[index]!);
    if (match === null || match[1] !== name) continue;
    let depth = 0;
    let opened = false;
    for (let cursor = index; cursor < lines.length; cursor++) {
      for (const character of stripQuoted(lines[cursor]!)) {
        if (character === '{') {
          depth += 1;
          opened = true;
        } else if (character === '}') {
          depth -= 1;
          if (opened && depth === 0) return { start: index, end: cursor };
        }
      }
    }
    throw new Error(`unterminated function '${name}'`);
  }
  throw new Error(`function '${name}' not found in the emitted module`);
}

export function functionText(module: string, name: string): string {
  const range = functionRange(module, name);
  return module
    .split('\n')
    .slice(range.start, range.end + 1)
    .join('\n');
}

export function occurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

export const CONNECT_REPLAY_LINES = [
  'const __oe_lifecycleHooks = __oe_host.bindings.__oe_connect;',
  'if (__oe_lifecycleHooks !== undefined) {',
  'for (const __oe_lifecycleHook of __oe_lifecycleHooks) {',
  'const __oe_lifecycleCleanup = __oe_lifecycleHook();',
  'if (typeof __oe_lifecycleCleanup === "function") __oe_scope.add(__oe_lifecycleCleanup);',
];

export const LIFECYCLE_SOURCE =
  SIDECAR +
  "import { onConnect, onDispose } from '@openelement/element';\n" +
  'function LifeCard(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  onConnect(() => { globalThis.__oeConnectRuns = (globalThis.__oeConnectRuns ?? 0) + 1; });\n' +
  '  onConnect(() => { globalThis.__oeSecondConnect = snapshot; });\n' +
  '  onDispose(() => { globalThis.__oeDisposeRuns = (globalThis.__oeDisposeRuns ?? 0) + 1; });\n' +
  '  return <span className="seed">{snapshot}</span>;\n' +
  '}\n' +
  'export default LifeCard;\n';

export const LIFECYCLE_SOURCE_NO_HOOKS =
  SIDECAR +
  "import { onConnect, onDispose } from '@openelement/element';\n" +
  'function LifeCard(props: { seed: number }) {\n' +
  '  const snapshot = props.seed;\n' +
  '  // onConnect(() => { globalThis.__oeConnectRuns = 1; });\n' +
  '  // onConnect(() => { globalThis.__oeSecondConnect = 1; });\n' +
  '  // onDispose(() => { globalThis.__oeDisposeRuns = 1; });\n' +
  '  return <span className="seed">{snapshot}</span>;\n' +
  '}\n' +
  'export default LifeCard;\n';
