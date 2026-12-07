import {
  compiledElementPlugin,
  type ModuleSemanticFacts,
  type ModuleVocabularyDescriptor,
} from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';

type ScanFacts = ModuleSemanticFacts & { readonly dynamicImportSpecifiers: readonly string[] };

// Same-dependency Compiler plugin, through its private Vite capability.
const { analyzeModuleForGraph } = compiledElementPlugin().api as {
  analyzeModuleForGraph(
    source: string,
    file: string,
    vocabulary: readonly ModuleVocabularyDescriptor[],
  ): ScanFacts;
};

export function analyzeRouterModule(source: string, file: string): ScanFacts {
  return analyzeModuleForGraph(source, file, ROUTER_MODULE_VOCABULARY);
}

export interface ModuleScanSources {
  analyzeRouterModule(source: string, file: string): ScanFacts;
}

/**
 * Discovery reads the Compiler project cache directly. The stable view there is
 * one frozen object per (file, source, vocabulary), so the per-scan-cycle
 * identity contract is owned in one place instead of by a second map here.
 */
export function createModuleScanSources(): ModuleScanSources {
  return { analyzeRouterModule };
}
