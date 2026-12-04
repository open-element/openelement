import { readFile } from 'node:fs/promises';
import {
  type BrowserEntryGraphArtifact,
  type BrowserEntryGraphEvaluation,
  evaluateBrowserEntryGraphArtifact,
} from '../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';

interface BrowserEntryGraphRead {
  artifact: BrowserEntryGraphArtifact | null;
  evaluation: BrowserEntryGraphEvaluation;
}

function unreadableGraph(
  reason: 'artifact-missing' | 'artifact-not-json',
  detail: string,
): BrowserEntryGraphRead {
  return {
    artifact: null,
    evaluation: {
      verdict: 'UNPROVEN',
      reason,
      detail,
      violations: [],
      diagnostics: { executorSupport: [], serverPrivate: [], authoring: [], leafSurface: [] },
      parsedOnlyExecutorResidues: [],
      loadedModuleCount: 0,
      chunkCount: 0,
      islandCount: 0,
      gateListDigest: null,
    },
  };
}

/** Read and prove an emitted graph before any consumer relies on its chunk facts. */
export async function readBrowserEntryGraph(path: string): Promise<BrowserEntryGraphRead> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch {
    return unreadableGraph('artifact-missing', 'the artifact file cannot be read');
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    return unreadableGraph('artifact-not-json', 'the artifact file is not valid JSON');
  }
  const evaluation = evaluateBrowserEntryGraphArtifact(value);
  // Both proven verdicts establish the complete artifact shape.
  const artifact = evaluation.verdict === 'UNPROVEN' ? null : (value as BrowserEntryGraphArtifact);
  return { artifact, evaluation };
}
