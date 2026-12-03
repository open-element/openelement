/**
 * published-consumer-smoke-main.ts — the `--smoke` entry surface of
 * tools/release/published-consumer-qualification.ts: the CLI phase order, the
 * fail-closed npm availability gate, and the optional jsDelivr CDN and Nitro
 * output smokes.
 */

import { runWithOutput } from '../lib/process.ts';
import { admitsRelease } from './published-consumer-gate.ts';
import { cdnAvailabilityDecision, npmAvailabilityDecision } from './published-consumer-registry.ts';
import {
  exactVersionStarterSmoke,
  nodeEsmSmoke,
  normalizeSlashes,
  parseConsumerSmokeOptions,
} from './published-consumer-smoke.ts';

async function jsdelivrSmoke(version: string): Promise<void> {
  console.log(`\n[jsDelivr CDN browser-safe export] @openelement/element@${version}/+esm`);
  const decision = await cdnAvailabilityDecision(version);
  if (!admitsRelease(decision)) {
    console.error(`  ${decision.verdict}: ${decision.reason}`);
    process.exit(1);
  }
  console.log(`  ok: ${decision.reason}`);
}

async function nitroSmoke(): Promise<void> {
  console.log('\n[Nitro output smoke]');

  for (const target of ['node', 'workers']) {
    console.log(`  pnpm --dir tests/fixtures/router-nitro run proof:${target}`);
    const result = await runWithOutput('pnpm', [
      '--dir',
      'tests/fixtures/router-nitro',
      'run',
      `proof:${target}`,
    ]);
    const output = result.stdout + result.stderr;
    if (!result.success) {
      console.error(`  ${target} failed:\n${output.slice(0, 2000)}`);
      process.exit(1);
    }
    if (!output.includes(`nitro proof ${target}:`)) {
      console.error(`  ${target} missing success marker`);
      process.exit(1);
    }
    const lastLine = output.trim().split('\n').slice(-1)[0];
    console.log(`  ok: ${lastLine}`);
  }
}

export async function consumerSmokeMain(args: readonly string[]): Promise<void> {
  const options = parseConsumerSmokeOptions(args);
  const projectRoot = normalizeSlashes(process.cwd());

  console.log('Consumer npm smoke test');
  console.log(
    `  mode: ${options.local ? 'local workspace' : `npm @openelement/element@${options.version}`}`,
  );
  if (options.runJsDelivr) console.log('  + jsDelivr CDN smoke');
  if (options.runNitro) console.log('  + Nitro output smoke');

  if (!options.local) {
    // Release gate, fail closed (#1216): only a confirmed registry 200 with a
    // matching version payload admits the smoke. A confirmed 404 is FAIL;
    // timeout/DNS/5xx/malformed responses are UNKNOWN. Both exit non-zero —
    // infra uncertainty can no longer skip this gate green.
    const availability = await npmAvailabilityDecision('@openelement/element', options.version);
    if (!admitsRelease(availability)) {
      console.error(`\nnpm availability gate: ${availability.verdict}: ${availability.reason}`);
      console.error('Use --local to smoke against workspace sources instead.');
      process.exit(1);
    }
    console.log(`  npm availability: ${availability.reason}`);
  }

  await nodeEsmSmoke(options.version, projectRoot, options.local);
  if (!options.local) await exactVersionStarterSmoke(options.version);

  if (options.runJsDelivr) {
    await jsdelivrSmoke(options.version);
  }

  if (options.runNitro) {
    await nitroSmoke();
  }

  console.log('\nAll smoke tests passed');
}
