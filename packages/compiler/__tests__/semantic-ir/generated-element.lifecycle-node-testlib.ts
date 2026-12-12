/** Helpers for compiler tests of generated element intrinsics. */

import { expect } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelModule,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  type GeneratedElementSite,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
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
