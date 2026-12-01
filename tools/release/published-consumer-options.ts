/**
 * published-consumer-options.ts — the qualification matrix's CLI options,
 * report model and runtime-manifest helper of
 * tools/release/published-consumer-qualification.ts.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { formatJson } from '@openelement/element/build-utils';
import { PACKAGE_VERSION } from '../repo/project-constants.ts';
import { VITE_DEV_PIN } from '../repo/deps-vite-check.ts';
import { CREATE_BIN } from './npm-manifest.ts';
import { normalizeVersion } from './published-consumer-gate.ts';

// ---------------------------------------------------------------------------
// Published-consumer qualification matrix
// ---------------------------------------------------------------------------

export type QualificationMode = 'starter' | 'runtime' | 'all';

/**
 * The create npm bin the qualification executes: the packed manifest declares
 * the bins (both spellings point at the same entry), and the sorted-first
 * name keeps the choice deterministic.
 */
export function createBinName(): string {
  return Object.keys(CREATE_BIN).sort()[0];
}

export interface QualificationOptions {
  mode: QualificationMode;
  reportPath: string;
  version: string;
}

export interface StepReport {
  command: string[];
  cwd: string;
  durationMs: number;
  exitCode: number;
  name: string;
  stderr: string;
  stdout: string;
}

export interface QualificationReport {
  environment: Record<string, string>;
  mode: QualificationMode;
  platform: { arch: string; os: string };
  startedAt: string;
  steps: StepReport[];
  version: string;
}

export function parseQualificationOptions(
  args: readonly string[],
  environment: Record<string, string | undefined> = process.env,
): QualificationOptions {
  const read = (flag: string): string | undefined => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const mode = read('--mode') ?? 'all';
  if (mode !== 'starter' && mode !== 'runtime' && mode !== 'all') {
    throw new Error(`--mode must be starter, runtime, or all; received ${mode}`);
  }
  return {
    mode,
    reportPath: read('--report') ?? 'published-consumer-report.json',
    version: normalizeVersion(
      read('--version') || environment.OPEN_ELEMENT_PUBLISHED_VERSION || PACKAGE_VERSION,
    ),
  };
}

export function tail(output: string): string {
  return output.length > 12_000 ? output.slice(-12_000) : output;
}

/**
 * The runtime-mode node-consumer manifest. `@openelement/router/vite`
 * top-level-imports vite (packages/router/src/vite/plugin-config.ts), and the
 * published router declares vite only as an OPTIONAL peer — npm never
 * auto-installs optional peers, so the verifier's dependency set must carry
 * the canonical dev pin itself (same pin the packaged-element author proof
 * installs through consumer-packaged-element.ts). This is a harness gap, not
 * a product defect: the `./vite` subpath requires vite by definition.
 */
export function nodeConsumerManifest(version: string): {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  private: boolean;
  type: 'module';
} {
  return {
    dependencies: Object.fromEntries(
      ['element', 'router'].map((pkg) => [`@openelement/${pkg}`, version]),
    ),
    devDependencies: { vite: VITE_DEV_PIN },
    private: true,
    type: 'module',
  };
}

export async function writeReport(path: string, report: QualificationReport): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, formatJson(report));
}
