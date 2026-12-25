/**
 * `createStyleBuildIntegration` loads the Tailwind 4 style provider selected by
 * the style plan. The document sheet is a CSS entry module compiled in the Vite
 * graph by `@tailwindcss/vite`, and the shared component sheet is compiled from
 * admitted candidates and linked from server-rendered shadow DSD templates.
 * Client-only shadow components use their own `styles`.
 */

import type { Plugin } from 'vite';
import {
  COMPONENT_SHEET_SPECIFIER,
  compileComponentStyleSheet,
  tailwindEntryPath,
} from '../tailwind.ts';
import type { SheetFileNameRecord } from './generated-sheets.ts';
import type { ResolvedStyleSelection, StyleProviderId } from './style-plan.ts';

/**
 * What the provider needs to compile the component stylesheet for a resolved
 * `(root, plan)` pair.
 */
export interface StyleSheetCompileInput {
  /**
   * The admitted class candidates for THIS sheet, in first-seen order, as the
   * owning registry recorded them.
   */
  readonly candidates: readonly string[];
}

/**
 * How the provider's DOCUMENT sheet reaches the build: a CSS entry module in
 * the Vite graph compiled by `@tailwindcss/vite`.
 */
export type StyleDocumentDelivery = 'graph-entry';

/** One engine's compile contract. */
export interface StyleProvider {
  /** The engine this adapter implements. */
  readonly id: StyleProviderId;
  /** The class dialects this adapter can compile. */
  readonly dialects: readonly string[];
  /** How the document sheet reaches the build. */
  readonly documentDelivery: StyleDocumentDelivery;
  /** Virtual module for explicit imports of the shared component stylesheet. */
  readonly componentSheetSpecifier: string;
  /** CSS entry module path imported by the generated client entry. */
  readonly documentSheetModule: string;
  /** Compile the shared component stylesheet for server-rendered shadow roots. */
  compileComponents(input: StyleSheetCompileInput): Promise<string>;
}

/** What one build or dev server mounts for the resolved style plan. */
export interface StyleBuildIntegration {
  readonly provider: StyleProvider;
  /** The plan this integration was built for (the dev channels read it back). */
  readonly plan: ResolvedStyleSelection;
  /**
   * Plugins mounted BEFORE the server-rendered discovery pass so Vite's CSS
   * pipeline compiles the virtual document entry as the graph reaches it.
   */
  readonly graphPlugins: Plugin[];
  /**
   * Plugins mounted AFTER the discovery pass so `buildStart` reads the
   * candidates that pass registered.
   */
  readonly sheetPlugins: Plugin[];
  /**
   * Factory creating fresh CSS transform plugins for nested authored `.css`
   * style-asset builds (the official peer keeps per-build resolver state).
   */
  readonly createCompilePlugins: () => Plugin[] | Promise<Plugin[]>;
  /** The component sheet's emission record. */
  readonly componentRecord: SheetFileNameRecord;
}

/** Inputs for assembling the style build integration. */
export interface StyleIntegrationInput {
  readonly root: string;
  readonly plan: ResolvedStyleSelection;
  /**
   * The candidates the COMPONENT sheet must carry: every admitted one, light
   * roots included. A light-root component's DOM can appear inside a shadow
   * layout, so a document-level class can end up in a tree only the component
   * sheet reaches.
   */
  componentSheetCandidates(): readonly string[];
}

function createTailwindProvider(root: string, plan: ResolvedStyleSelection): StyleProvider {
  return {
    id: 'tailwind',
    dialects: ['tailwind4'],
    documentDelivery: 'graph-entry',
    componentSheetSpecifier: COMPONENT_SHEET_SPECIFIER,
    documentSheetModule: tailwindEntryPath(root),
    async compileComponents({ candidates }) {
      if (candidates.length === 0) return '';
      return await compileComponentStyleSheet(root, plan, candidates);
    },
  };
}

/** Assemble the selected Tailwind integration for a build or dev server. */
export async function createStyleBuildIntegration(
  input: StyleIntegrationInput,
): Promise<StyleBuildIntegration> {
  const { root, plan } = input;
  const { componentStyleSheetPlugin, tailwindEntryPlugin, tailwindPlugins } =
    await import('../tailwind.ts');
  const provider = createTailwindProvider(root, plan);
  const componentRecord: SheetFileNameRecord = { fileName: undefined };
  return {
    provider,
    plan,
    componentRecord,
    graphPlugins: [tailwindEntryPlugin(root, plan), ...(await tailwindPlugins())],
    createCompilePlugins: () => tailwindPlugins(),
    sheetPlugins: [
      componentStyleSheetPlugin(root, plan, input.componentSheetCandidates, componentRecord),
    ],
  };
}
