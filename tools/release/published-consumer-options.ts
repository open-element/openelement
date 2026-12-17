/**
 * published-consumer-options.ts — the qualification matrix's CLI options,
 * report model and runtime-manifest helper of
 * tools/release/published-consumer-qualification.ts.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { formatJson } from '@openelement/element/build-utils';
import { PACKAGE_VERSION } from '../lib/release-roster.ts';
import type { GateDecision } from './published-consumer-registry.ts';
export function normalizeVersion(version: string): string {
  return version.startsWith('v') ? version.slice(1) : version;
}

// ---------------------------------------------------------------------------
// Published-consumer qualification matrix
// ---------------------------------------------------------------------------

type QualificationMode = 'starter' | 'runtime' | 'all';

interface QualificationOptions {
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
  availability?: { npm: GateDecision; jsDelivr?: GateDecision };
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
  const { values } = parseArgs({
    args: [...args],
    options: {
      mode: { type: 'string' },
      report: { type: 'string' },
      version: { type: 'string' },
    },
  });
  const mode = values.mode ?? 'all';
  if (mode !== 'starter' && mode !== 'runtime' && mode !== 'all') {
    throw new Error(`--mode must be starter, runtime, or all; received ${mode}`);
  }
  return {
    mode,
    reportPath: values.report ?? 'published-consumer-report.json',
    version: normalizeVersion(
      values.version || environment.OPEN_ELEMENT_PUBLISHED_VERSION || PACKAGE_VERSION,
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
 * the tagged release's dev pin (same pin the packaged-element author proof
 * installs through consumer-packaged-element.ts). This is a harness gap, not
 * a product defect: the `./vite` subpath requires vite by definition.
 */
export function nodeConsumerManifest(
  version: string,
  vitePin: string,
): {
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  private: boolean;
  type: 'module';
} {
  return {
    dependencies: Object.fromEntries(
      ['element', 'router'].map((pkg) => [`@openelement/${pkg}`, version]),
    ),
    devDependencies: { vite: vitePin },
    private: true,
    type: 'module',
  };
}

export async function writeReport(path: string, report: QualificationReport): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, formatJson(report));
}
