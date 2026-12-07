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

/** Discovery shares all facts for the same file and source bytes. */
export function createModuleScanSources(): ModuleScanSources {
  const facts = new Map<string, { source: string; result: ScanFacts }>();
  return {
    analyzeRouterModule(source: string, file: string): ScanFacts {
      const previous = facts.get(file);
      if (previous?.source === source) return previous.result;
      const result = analyzeRouterModule(source, file);
      facts.set(file, { source, result });
      return result;
    },
  };
}
