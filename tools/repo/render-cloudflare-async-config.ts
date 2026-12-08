/**
 * Render the bounded Cloudflare Queue/DLQ/Cron overlay for the SaaS Worker.
 *
 * `apps/saas/wrangler.jsonc` is the ONE provider-safe Wrangler source: the
 * tracked config carries no Queue, Cron or service bindings, so a base
 * deployment never depends on async resources that have not been provisioned.
 * Async provisioning is a derived artifact: this generator reads that base,
 * takes the scanner Worker name from `apps/saas/scanner-wrangler.jsonc` (the
 * service-binding target has exactly one hand-written home), and takes every
 * queue name from the application's `lib/cloudflare-queues.ts` constants, so
 * the binding list the application code sends through and the provider config
 * cannot drift.
 *
 * The overlay is written to a Git-ignored path by design: it is deployment
 * input, never a tracked second source. `render-cloudflare-async-config.test.ts`
 * is the consumer-form guard — it pins the bounded retry/batch values, the
 * DLQ chain terminals, the scanner service name, the README's queue creation
 * list, and every producer binding the non-test application code
 * (`app/**` + `lib/**`, direct `env.<BINDING>.send(…)` or the
 * `const queue = env.<BINDING>; queue.send(…)` alias) actually sends through.
 * Every read and validation happens before the write, so a missing, unreadable
 * or invalid tracked source fails the render closed without leaving an overlay;
 * the guard drives those shapes on a temporary root.
 *
 * Usage (from the repository root):
 *   vp run --no-cache --fail-if-no-match --filter @openelement/saas render:workers-config
 *   # or: node tools/repo/render-cloudflare-async-config.ts [--out <path>]
 */
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import {
  ATTACHMENT_SCAN_DLQ_NAME,
  ATTACHMENT_SCAN_PERSISTENCE_DLQ_NAME,
  ATTACHMENT_SCAN_QUEUE_NAME,
  PAYMENT_EVENT_DLQ_NAME,
  PAYMENT_EVENT_PERSISTENCE_DLQ_NAME,
  PAYMENT_EVENT_QUEUE_NAME,
} from '../../apps/saas/lib/cloudflare-queues.ts';

/** The safe base Wrangler source, relative to the repository root. */
export const BASE_CONFIG_PATH = 'apps/saas/wrangler.jsonc';
/** The scanner Worker's own tracked config (service-binding target name). */
export const SCANNER_CONFIG_PATH = 'apps/saas/scanner-wrangler.jsonc';
/** The Git-ignored rendered overlay (the root .gitignore carries the pattern). */
export const ASYNC_OVERLAY_PATH = 'apps/saas/.wrangler-async.generated.json';

/** The application-owned multi-handler entry the async overlay must deploy. */
export const APPLICATION_ENTRY = 'cloudflare-entry.ts';
/** The lifecycle reconciliation cadence; the handler's `scheduled` entry requires it. */
export const LIFECYCLE_CRON = '*/5 * * * *';
/** The service-binding name `lib/cloudflare-handlers.ts` calls on for scans. */
export const SCANNER_SERVICE_BINDING = 'ATTACHMENT_SCANNER';

/** Batch bounds are a reviewed property of the overlay, not free parameters. */
const MAX_BATCH_SIZE = 10;
const MAX_BATCH_TIMEOUT = 5;

export interface WranglerConfig {
  name?: string;
  main?: string;
  queues?: unknown;
  triggers?: unknown;
  services?: unknown;
  [key: string]: unknown;
}

export interface QueueConsumer {
  queue: string;
  max_batch_size: number;
  max_batch_timeout: number;
  max_retries: number;
  retry_delay: number;
  dead_letter_queue?: string;
}

export interface QueueProducer {
  binding: string;
  queue: string;
}

export interface AsyncOverlay extends WranglerConfig {
  queues: { producers: QueueProducer[]; consumers: QueueConsumer[] };
  triggers: { crons: string[] };
  services: { binding: string; service: string }[];
}

/** A DLQ consumer retries its persistence write longer than the live consumer. */
const DLQ_MAX_RETRIES = 10;
const DLQ_RETRY_DELAY_SECONDS = 60;
const LIVE_MAX_RETRIES = 3;
const LIVE_RETRY_DELAY_SECONDS = 30;

function boundedConsumer(
  queue: string,
  deadLetterQueue: string,
  maxRetries: number,
  retryDelay: number,
): QueueConsumer {
  return {
    queue,
    max_batch_size: MAX_BATCH_SIZE,
    max_batch_timeout: MAX_BATCH_TIMEOUT,
    max_retries: maxRetries,
    retry_delay: retryDelay,
    dead_letter_queue: deadLetterQueue,
  };
}

/**
 * The one queue chain: each live queue retries a bounded number of times and
 * its DLQ consumer persists the dead letter before acking; a DLQ consumer that
 * exhausts its own bounded retries parks the message in a terminal persistence
 * queue with no consumer (operator-inspectable, never silently dropped).
 */
export function queueConsumers(): QueueConsumer[] {
  return [
    boundedConsumer(
      ATTACHMENT_SCAN_QUEUE_NAME,
      ATTACHMENT_SCAN_DLQ_NAME,
      LIVE_MAX_RETRIES,
      LIVE_RETRY_DELAY_SECONDS,
    ),
    boundedConsumer(
      ATTACHMENT_SCAN_DLQ_NAME,
      ATTACHMENT_SCAN_PERSISTENCE_DLQ_NAME,
      DLQ_MAX_RETRIES,
      DLQ_RETRY_DELAY_SECONDS,
    ),
    boundedConsumer(
      PAYMENT_EVENT_QUEUE_NAME,
      PAYMENT_EVENT_DLQ_NAME,
      LIVE_MAX_RETRIES,
      LIVE_RETRY_DELAY_SECONDS,
    ),
    boundedConsumer(
      PAYMENT_EVENT_DLQ_NAME,
      PAYMENT_EVENT_PERSISTENCE_DLQ_NAME,
      DLQ_MAX_RETRIES,
      DLQ_RETRY_DELAY_SECONDS,
    ),
  ];
}

/** The producer bindings the lifecycle code sends through (`env.<binding>.send`). */
export function queueProducers(): QueueProducer[] {
  return [
    { binding: 'ATTACHMENT_SCAN_QUEUE', queue: ATTACHMENT_SCAN_QUEUE_NAME },
    { binding: 'PAYMENT_EVENT_QUEUE', queue: PAYMENT_EVENT_QUEUE_NAME },
  ];
}

/** The scanner Worker's valid Worker name (`[a-z0-9-]`, no leading dash). */
const SCANNER_WORKER_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

function assertSafeBase(base: WranglerConfig): void {
  if (base.main !== APPLICATION_ENTRY) {
    throw new Error(
      `${BASE_CONFIG_PATH} must keep its application-owned async entry ` +
        `(main === '${APPLICATION_ENTRY}').`,
    );
  }
  for (const key of ['queues', 'triggers', 'services'] as const) {
    if (base[key] !== undefined) {
      throw new Error(
        `${BASE_CONFIG_PATH} must stay provider-safe and async-binding-free; ` +
          `it already declares '${key}'. The async overlay is the single provisioning surface.`,
      );
    }
  }
}

/**
 * The scanner Worker name is the service-binding target. It is read from the
 * scanner's own tracked config instead of being repeated here, and that config
 * must stay async-binding-free so the overlay remains the only async surface.
 */
export function scannerServiceName(scanner: WranglerConfig): string {
  if (typeof scanner.name !== 'string' || !SCANNER_WORKER_NAME.test(scanner.name)) {
    throw new Error(`${SCANNER_CONFIG_PATH} must name the scanner Worker ('name' in [a-z0-9-]).`);
  }
  for (const key of ['queues', 'triggers', 'services'] as const) {
    if (scanner[key] !== undefined) {
      throw new Error(
        `${SCANNER_CONFIG_PATH} must stay async-binding-free; it declares '${key}'. ` +
          `The async overlay is the single provisioning surface.`,
      );
    }
  }
  return scanner.name;
}

/**
 * Render the overlay from the safe base plus the scanner config. Pure: no
 * file system, so the guard test can drive every failure branch directly.
 */
export function renderAsyncOverlay(base: WranglerConfig, scanner: WranglerConfig): AsyncOverlay {
  assertSafeBase(base);
  const scannerService = scannerServiceName(scanner);
  return {
    ...base,
    queues: { producers: queueProducers(), consumers: queueConsumers() },
    triggers: { crons: [LIFECYCLE_CRON] },
    services: [{ binding: SCANNER_SERVICE_BINDING, service: scannerService }],
  };
}

/** Every provider queue the overlay references, in provisioning order. */
export function referencedQueueNames(overlay: AsyncOverlay): string[] {
  const names: string[] = [];
  const remember = (name: string): void => {
    if (!names.includes(name)) names.push(name);
  };
  for (const producer of overlay.queues.producers) remember(producer.queue);
  for (const consumer of overlay.queues.consumers) {
    remember(consumer.queue);
    if (consumer.dead_letter_queue !== undefined) {
      remember(consumer.dead_letter_queue);
    }
  }
  return names;
}

async function readJsonc(file: string, relativePath: string): Promise<WranglerConfig> {
  const text = await readFile(file, 'utf8');
  const parsed = ts.parseConfigFileTextToJson(file, text);
  if (parsed.error !== undefined) {
    throw new Error(
      `${relativePath} is not valid JSONC: ` +
        ts.flattenDiagnosticMessageText(parsed.error.messageText, ' '),
    );
  }
  const config: unknown = parsed.config;
  // `ts.parseConfigFileTextToJson` already refuses a non-object root inside its
  // own diagnostic; this guard is a second line of defense that keeps the
  // refusal local if that parser behavior ever changes.
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error(`${relativePath} must contain a JSON object.`);
  }
  return config as WranglerConfig;
}

export interface WranglerSources {
  base: WranglerConfig;
  scanner: WranglerConfig;
}

/** Read the two tracked sources (the only hand-written provider configs). */
export async function readRepoWranglerSources(root: string): Promise<WranglerSources> {
  return {
    base: await readJsonc(join(root, BASE_CONFIG_PATH), BASE_CONFIG_PATH),
    scanner: await readJsonc(join(root, SCANNER_CONFIG_PATH), SCANNER_CONFIG_PATH),
  };
}

/** Read the two tracked sources and render the overlay. */
export async function renderRepoAsyncOverlay(root: string): Promise<AsyncOverlay> {
  const { base, scanner } = await readRepoWranglerSources(root);
  return renderAsyncOverlay(base, scanner);
}

/**
 * Render the overlay from the tracked sources and write it to `out` (resolved
 * against `root`). Every read and every refusal happens BEFORE the write, so a
 * missing, unreadable or invalid source never leaves an overlay behind; the
 * guard test drives this CLI-shaped boundary on a temporary root.
 */
export async function writeAsyncOverlay(
  root: string,
  out: string,
): Promise<{ overlay: AsyncOverlay; written: string }> {
  const written = resolve(root, out);
  // A refusal (or a crash) must not leave the PREVIOUS overlay deployable: an
  // operator could `wrangler deploy --config` that stale file. Remove it
  // before rendering, then publish the new one atomically through a temp file
  // so a partial write can never be observed either.
  await rm(written, { force: true });
  const overlay = await renderRepoAsyncOverlay(root);
  const staged = `${written}.${process.pid}.tmp`;
  await writeFile(staged, `${JSON.stringify(overlay, null, 2)}\n`);
  await rename(staged, written);
  return { overlay, written };
}

function usage(): never {
  throw new Error('usage: render-cloudflare-async-config.ts [--out <path>]');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let out = ASYNC_OVERLAY_PATH;
  if (args.length > 0) {
    if (args.length !== 2 || args[0] !== '--out' || args[1] === '') usage();
    out = args[1]!;
  }
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  const { overlay, written } = await writeAsyncOverlay(repoRoot, out);
  console.log(`rendered ${relative(repoRoot, written)}`);
  console.log(`create these queues before deploying: ${referencedQueueNames(overlay).join(', ')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
