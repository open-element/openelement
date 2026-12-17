/**
 * Shared helpers for the server-component composition suites.
 *
 * Split out of `server-component-composition.test.ts` (Alpha18 wave 3b): the
 * generated-host registry, scratch-dir importer and authored island sources
 * live here once; the suites own the assertions. Extracted verbatim.
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { compileGeneratedElementIfAdmitted } from '../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { markerText, textSlotMarker } from '../../element/src/internal/compiled/runtime/markers.ts';
import { SSR_REGISTRY_GENERATED_HOSTS } from '@openelement/protocol/registry-markers';

export const FILE = '/proj/app/routes/panel.tsx';

export type Props = Record<string, unknown>;

export type GeneratedHostRenderer = (
  props: Readonly<Record<string, unknown>>,
  lightChildren: string | undefined,
  attributes: readonly (readonly [string, string])[] | undefined,
  styleLinks?: readonly string[],
  nestedHost?: unknown,
) => unknown;

export interface GeneratedHost {
  readonly element: CustomElementConstructor;
  readonly ssrHost: GeneratedHostRenderer | undefined;
  readonly code: string;
}

export function withRegistry<T>(entries: ReadonlyMap<string, GeneratedHost>, body: () => T): T {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'customElements');
  const hostRenderers = new Map<string, unknown>();
  for (const [tag, entry] of entries) {
    if (entry.ssrHost !== undefined) hostRenderers.set(tag, entry.ssrHost);
  }
  const registry: Record<string, unknown> = {
    get: (tag: string) => entries.get(tag)?.element,
  };
  registry[SSR_REGISTRY_GENERATED_HOSTS] = hostRenderers;
  Object.defineProperty(globalThis, 'customElements', {
    configurable: true,
    value: registry,
  });
  try {
    return body();
  } finally {
    if (original) Object.defineProperty(globalThis, 'customElements', original);
    else delete (globalThis as Record<string, unknown>).customElements;
  }
}

export let scratch: string;

export let serial = 0;

export async function setupSuite(): Promise<void> {
  // The generated modules import '@openelement/element/...' — bare specifiers
  // that only resolve inside the workspace, so the scratch dir lives under the
  // repo's own node_modules (same channel the XSS matrix uses). The anchor is
  // this file's location, never `process.cwd()`: the canonical task runs vitest
  // from `packages/compiler`, where a cwd-anchored scratch dir has no
  // `@openelement/element` link to walk up to.
  scratch = await mkdtemp(
    join(
      import.meta.dirname,
      '..',
      '..',
      '..',
      'node_modules',
      '.oe-server-component-composition-',
    ),
  );
}

export async function teardownSuite(): Promise<void> {
  if (scratch) await rm(scratch, { recursive: true, force: true });
}

async function writeEmitted(code: string, fileName: string): Promise<string> {
  const js = ts.transpileModule(code, {
    fileName,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const file = join(scratch, `emitted-${serial++}.mjs`);
  await writeFile(file, js);
  return pathToFileURL(file).href;
}

export async function importEmitted(
  code: string,
  fileName: string,
): Promise<Record<string, unknown>> {
  return import(await writeEmitted(code, fileName));
}

export async function loadPage(code: string, terms?: string): Promise<(props: unknown) => string> {
  const source = terms
    ? code.replaceAll('./terms.tsx', await writeEmitted(terms, 'terms.tsx'))
    : code;
  const page = await importEmitted(source, 'page.tsx');
  return page.Page as (props: unknown) => string;
}

export function islandSource(
  tag: string,
  root: 'light' | 'shadow',
  jsx: string,
  parameters = '',
  setup = '',
  imports = '',
): string {
  return `import { defineIslandConfig } from '@openelement/router';
${imports}
export const openElement = defineIslandConfig({ tag: '${tag}', root: '${root}' });
export default function Host(${parameters}) {
${setup}
  return (
    <>
${jsx}
    </>
  );
}
`;
}

export async function generatedHost(source: string, tag: string): Promise<GeneratedHost> {
  const fileName = `/proj/app/islands/${tag}.tsx`;
  const compiled = compileGeneratedElementIfAdmitted(source, fileName, { site: { tag } });
  if (compiled === null) {
    throw new Error(
      `the generated element lane declined <${tag}>; the fixture must be an admitted island`,
    );
  }
  const mod = await importEmitted(compiled.code, fileName);
  const element = mod.default;
  if (typeof element !== 'function') {
    throw new Error(`the emitted module for <${tag}> did not export its element class as default`);
  }
  if (compiled.ssrHostExport === null) {
    return {
      element: element as CustomElementConstructor,
      ssrHost: undefined,
      code: compiled.code,
    };
  }
  const ssrHost = mod[compiled.ssrHostExport];
  if (typeof ssrHost !== 'function') {
    throw new Error(
      `the emitted module for <${tag}> declared ${compiled.ssrHostExport} but did not export it`,
    );
  }
  return {
    element: element as CustomElementConstructor,
    ssrHost: ssrHost as GeneratedHostRenderer,
    code: compiled.code,
  };
}

export function withClaimRange(ordinal: number, markup: string): string {
  return `<!--oe:r:${ordinal}-->${markup}<!--oe:/r:${ordinal}-->`;
}

export function withTextSlot(value: string, ordinal = 0): string {
  return `<!--${markerText(textSlotMarker(ordinal))}-->${value}<!--${markerText(textSlotMarker(ordinal, true))}-->`;
}
