import { OpenElementError, type CompilerDiagnostic } from '@openelement/protocol/errors';
import { camelToKebab, type RootMode } from '@openelement/protocol/island';
import type {
  ComponentManifestEntry,
  ComponentManifestModule,
  CustomElementsManifest,
} from '@openelement/protocol/manifest';
import {
  analyzeModule,
  type AnalyzedComponent,
  type ModuleAnalysis,
  type PropInfo,
} from './liveness.ts';
import { generateClientModule, generateStaticClientStub } from './codegen-client.ts';
import { generateServerModule, type ResolveImport, type SsrCodegenOptions } from './codegen-ssr.ts';
import { throwIfErrorDiagnostics } from './parse.ts';
export interface CompileComponentOptions extends SsrCodegenOptions {
  readonly filePath: string;
  readonly tag?: string;
  readonly componentName?: string;
}
export interface CompileComponentResult {
  readonly filePath: string;
  readonly tag: string;
  readonly componentName: string;
  readonly liveness: 'live' | 'static';
  readonly rootMode: RootMode;
  readonly formAssociated: boolean;
  readonly props: readonly PropInfo[];
  readonly cssImports: readonly string[];
  readonly clientCode: string;
  readonly ssrCode: string;
  readonly diagnostics: readonly CompilerDiagnostic[];
}
export interface CompileServerModuleOptions extends SsrCodegenOptions {
  readonly filePath: string;
  readonly tag?: string;
}
export interface CompileServerModuleResult {
  readonly filePath: string;
  readonly tag: string;
  readonly components: readonly string[];
  readonly cssImports: readonly string[];
  readonly code: string;
  readonly ssrCode: string;
  readonly diagnostics: readonly CompilerDiagnostic[];
}
export interface CemModuleInput {
  readonly filePath: string;
  readonly source: string;
}
function primaryComponent(
  analysis: ModuleAnalysis,
  requested: string | undefined,
): AnalyzedComponent | null {
  if (requested) {
    const match = analysis.components.find(
      (component) => component.name === requested || component.exportName === requested,
    );
    if (match) return match;
  }
  return (
    analysis.defaultComponent ??
    analysis.components.find((component) => component.liveness === 'live') ??
    analysis.components[0] ??
    analysis.localComponents[0] ??
    null
  );
}
export function compileComponent(
  source: string,
  options: CompileComponentOptions,
): CompileComponentResult {
  const analysis = analyzeModule(source, options.filePath, {
    clientOnly: options.clientOnly,
    tag: options.tag,
  });
  throwIfErrorDiagnostics(analysis.diagnostics);
  const primary = primaryComponent(analysis, options.componentName);
  if (!primary) {
    throw new OpenElementError(
      'OEC9001',
      `No exported JSX component found in ${options.filePath}.`,
      {
        loc: { file: options.filePath, line: 1, column: 1 },
        reason: 'The compiler found no default or named function component returning JSX.',
        fix: 'Export a default function component that returns JSX.',
        diagnostics: analysis.diagnostics,
      },
    );
  }
  const target =
    (options as CompileComponentOptions & { readonly __oeTarget?: 'client' | 'server' })
      .__oeTarget ?? 'both';
  const clientCode =
    target === 'server'
      ? ''
      : primary.liveness === 'live'
        ? generateClientModule(analysis, primary, options)
        : generateStaticClientStub(primary);
  const ssrCode = target === 'client' ? '' : generateServerModule(analysis, options);
  return {
    filePath: options.filePath,
    tag: primary.tag,
    componentName: primary.name,
    liveness: primary.liveness,
    rootMode: primary.rootMode,
    formAssociated: primary.formAssociated,
    props: primary.props,
    cssImports: primary.cssImports,
    clientCode,
    ssrCode,
    diagnostics: analysis.diagnostics,
  };
}
export function compileServerModule(
  source: string,
  options: CompileServerModuleOptions,
): CompileServerModuleResult {
  const analysis = analyzeModule(source, options.filePath, {
    clientOnly: options.clientOnly,
    tag: options.tag,
  });
  throwIfErrorDiagnostics(analysis.diagnostics);
  const code = generateServerModule(analysis, options);
  return {
    filePath: options.filePath,
    tag: analysis.tag,
    components: analysis.components.map((component) => component.name),
    cssImports: analysis.cssImports,
    code,
    ssrCode: code,
    diagnostics: analysis.diagnostics,
  };
}
function declarationFor(component: AnalyzedComponent): ComponentManifestEntry {
  return {
    kind: 'class',
    name: component.name,
    tagName: component.tag,
    customElement: true,
    description: `OpenElement ${component.rootMode} DOM component <${component.tag}>.`,
    attributes: component.props.map((prop) => ({
      name: camelToKebab(prop.name),
      fieldName: prop.name,
      type: prop.type ?? 'unknown',
      ...(prop.defaultValueCode !== undefined ? { default: prop.defaultValueCode } : {}),
    })),
    members: component.props.map((prop) => ({
      name: prop.name,
      kind: 'field',
      type: prop.type ?? 'unknown',
    })),
    events: component.events.map((name) => ({ name, type: 'CustomEvent' })),
    slots: component.slots.map((name) => ({ name })),
  };
}
export function extractCem(modules: readonly CemModuleInput[]): CustomElementsManifest {
  const manifestModules: ComponentManifestModule[] = [];
  for (const input of modules) {
    const analysis = analyzeModule(input.source, input.filePath);
    throwIfErrorDiagnostics(analysis.diagnostics);
    if (analysis.components.length === 0) continue;
    const declarations = analysis.components.map(declarationFor);
    const exportsList: Array<{
      kind: 'js' | 'custom-element-definition';
      name: string;
      declaration: { name: string; module: string };
    }> = [];
    for (const component of analysis.components) {
      exportsList.push(
        {
          kind: 'js',
          name: component.exportName === 'default' ? 'default' : component.name,
          declaration: { name: component.name, module: input.filePath },
        },
        {
          kind: 'custom-element-definition',
          name: component.tag,
          declaration: { name: component.name, module: input.filePath },
        },
      );
    }
    manifestModules.push({
      kind: 'javascript-module',
      path: input.filePath,
      declarations,
      exports: exportsList,
    });
  }
  return { schemaVersion: '2.1.0', modules: manifestModules };
}
export type { ResolveImport };
