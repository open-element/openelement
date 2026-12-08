/**
 * Consumer-form guard for the rendered Cloudflare async overlay.
 *
 * The deployment binding list has one source: `apps/saas/wrangler.jsonc` (the
 * provider-safe base) plus the scanner Worker's own tracked config, rendered
 * through `render-cloudflare-async-config.ts`. This test proves the rendered
 * overlay is bounded, that its DLQ chains terminate, and that its producer
 * bindings and scanner service are the ones the application's lifecycle code
 * actually calls — the facts the README claims. It also proves the two tracked
 * configs stay async-binding-free, so no hand-written second provisioning
 * surface can appear beside the generated overlay.
 */
import { access, chmod, mkdir, mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';
import {
  ASYNC_OVERLAY_PATH,
  BASE_CONFIG_PATH,
  LIFECYCLE_CRON,
  SCANNER_CONFIG_PATH,
  SCANNER_SERVICE_BINDING,
  APPLICATION_ENTRY,
  readRepoWranglerSources,
  referencedQueueNames,
  renderAsyncOverlay,
  renderRepoAsyncOverlay,
  writeAsyncOverlay,
  type AsyncOverlay,
  type QueueConsumer,
} from './render-cloudflare-async-config.ts';
import {
  ATTACHMENT_SCAN_DLQ_NAME,
  ATTACHMENT_SCAN_PERSISTENCE_DLQ_NAME,
  ATTACHMENT_SCAN_QUEUE_NAME,
  PAYMENT_EVENT_DLQ_NAME,
  PAYMENT_EVENT_PERSISTENCE_DLQ_NAME,
  PAYMENT_EVENT_QUEUE_NAME,
} from '../../apps/saas/lib/cloudflare-queues.ts';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const LIFECYCLE_SOURCE = readFile(
  new URL('../../apps/saas/lib/cloudflare-lifecycle.ts', import.meta.url),
  'utf8',
);
const HANDLERS_SOURCE = readFile(
  new URL('../../apps/saas/lib/cloudflare-handlers.ts', import.meta.url),
  'utf8',
);

/** The provider queues the code consumes through the exported handlers. */
const CONSUMED_QUEUES = new Set([
  ATTACHMENT_SCAN_QUEUE_NAME,
  ATTACHMENT_SCAN_DLQ_NAME,
  PAYMENT_EVENT_QUEUE_NAME,
  PAYMENT_EVENT_DLQ_NAME,
]);
/** Terminal holding queues: a DLQ consumer that exhausts its retries parks here. */
const TERMINAL_QUEUES = new Set([
  ATTACHMENT_SCAN_PERSISTENCE_DLQ_NAME,
  PAYMENT_EVENT_PERSISTENCE_DLQ_NAME,
]);

function overlay(): Promise<AsyncOverlay> {
  return renderRepoAsyncOverlay(repoRoot);
}

/** Application source roots whose `env.<QUEUE_BINDING>.send(…)` calls must be
 * covered by the overlay's producer list. Test sources are excluded: they name
 * bindings without deploying them. */
const PRODUCER_SOURCE_ROOTS = ['apps/saas/app', 'apps/saas/lib'] as const;

/** The producer call sites OUTSIDE the lifecycle Cron path. The lifecycle-only
 * guard missed these; pinning them by name keeps a rename or a new binding from
 * silently reaching deployment without an overlay producer. */
const PINNED_PRODUCER_SOURCES = [
  'apps/saas/app/route-logic/upload.ts',
  'apps/saas/app/routes/api/stripe-webhook.ts',
] as const;

interface ProducerBindingUse {
  binding: string;
  file: string;
}

/** Unwrap the casts/parentheses a queue alias initializer usually carries. */
function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/** The binding name of a `<…>.env.<BINDING>` property access, else null. */
function envBindingName(node: ts.Expression): string | null {
  if (!ts.isPropertyAccessExpression(node)) return null;
  const name = node.name.text;
  if (!/^[A-Z][A-Z0-9_]*$/.test(name)) return null;
  const owner = node.expression;
  const isEnvOwner = ts.isIdentifier(owner)
    ? owner.text === 'env'
    : owner.getText().endsWith('.env');
  return isEnvOwner ? name : null;
}

/** Every `env.<BINDING>.send(…)` in one source, including the
 * `const queue = ctx.env.<BINDING>; queue.send(…)` alias spelling. */
function producerBindingUses(file: string, source: string): ProducerBindingUse[] {
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const aliases = new Map<string, string>();
  const uses: ProducerBindingUse[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const binding = envBindingName(unwrapExpression(node.initializer));
      if (binding !== null) aliases.set(node.name.text, binding);
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'send'
    ) {
      const target = node.expression.expression;
      const binding =
        envBindingName(target) ??
        (ts.isIdentifier(target) ? (aliases.get(target.text) ?? null) : null);
      if (binding !== null) uses.push({ binding, file });
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  return uses;
}

/** Scan every non-test application source for producer send calls. */
async function applicationProducerBindings(root: string): Promise<ProducerBindingUse[]> {
  const uses: ProducerBindingUse[] = [];
  for (const sourceRoot of PRODUCER_SOURCE_ROOTS) {
    const entries = await readdir(join(root, sourceRoot), { recursive: true });
    for (const entry of entries) {
      const relative = `${sourceRoot}/${entry.split(sep).join('/')}`;
      if (!/\.(?:ts|tsx)$/.test(relative)) continue;
      if (relative.includes('__tests__') || /\.(?:test|spec)\.tsx?$/.test(relative)) continue;
      uses.push(...producerBindingUses(relative, await readFile(join(root, relative), 'utf8')));
    }
  }
  return uses;
}

test('the overlay renders from the one safe Wrangler base and preserves it', async () => {
  const { base, scanner } = await readRepoWranglerSources(repoRoot);
  const rendered = await overlay();

  expect(base.main).toBe(APPLICATION_ENTRY);
  expect(rendered.main).toBe(base.main);
  // Every base key survives unchanged; the overlay only adds async sections.
  for (const [key, value] of Object.entries(base)) {
    expect(rendered[key], `base key ${key}`).toEqual(value);
  }
  expect(Object.keys(rendered).sort()).toEqual(
    [...Object.keys(base), 'queues', 'triggers', 'services'].sort(),
  );
  expect(rendered.services).toEqual([{ binding: SCANNER_SERVICE_BINDING, service: scanner.name }]);
  expect(rendered.triggers).toEqual({ crons: [LIFECYCLE_CRON] });
});

test('every consumer is bounded and every dead-letter chain terminates', async () => {
  const rendered = await overlay();
  const consumers = rendered.queues.consumers;
  const queues = new Map(consumers.map((consumer) => [consumer.queue, consumer]));

  for (const consumer of consumers) {
    // A finite, non-zero batch/timeout/retry budget is the "bounded" claim.
    expect(Number.isInteger(consumer.max_batch_size)).toBe(true);
    expect(consumer.max_batch_size).toBeGreaterThan(0);
    expect(consumer.max_batch_size).toBeLessThanOrEqual(10);
    expect(Number.isInteger(consumer.max_batch_timeout)).toBe(true);
    expect(consumer.max_batch_timeout).toBeGreaterThan(0);
    expect(consumer.max_batch_timeout).toBeLessThanOrEqual(5);
    expect(Number.isInteger(consumer.max_retries)).toBe(true);
    expect(consumer.max_retries).toBeGreaterThan(0);
    expect(consumer.max_retries).toBeLessThanOrEqual(10);
    expect(consumer.retry_delay).toBeGreaterThan(0);
    expect(
      TERMINAL_QUEUES.has(consumer.dead_letter_queue ?? '') ||
        queues.has(consumer.dead_letter_queue ?? ''),
      `${consumer.queue} dead-letter target must be a known provider queue`,
    ).toBe(true);
  }

  // Walk every chain: it must reach a terminal queue in at most one queue hop
  // per DLQ stage and never loop.
  for (const consumer of consumers) {
    const seen = new Set<string>([consumer.queue]);
    let target = consumer.dead_letter_queue;
    while (target !== undefined && !TERMINAL_QUEUES.has(target)) {
      expect(seen.has(target), `${consumer.queue} dead-letter chain must not cycle`).toBe(false);
      seen.add(target);
      const next = queues.get(target);
      expect(next, `${target} must have a consumer while it is not terminal`).toBeDefined();
      target = next?.dead_letter_queue;
    }
    expect(target, `${consumer.queue} dead-letter chain must terminate`).toBeDefined();
    expect(TERMINAL_QUEUES.has(target!)).toBe(true);
  }

  // The two terminal persistence queues are holding queues, never consumed.
  for (const terminal of TERMINAL_QUEUES) {
    expect(queues.has(terminal), `${terminal} must stay a terminal holding queue`).toBe(false);
  }
});

test('producers are every env queue binding the application code sends through', async () => {
  const rendered = await overlay();
  const uses = await applicationProducerBindings(repoRoot);

  expect(rendered.queues.producers).toEqual([
    { binding: 'ATTACHMENT_SCAN_QUEUE', queue: ATTACHMENT_SCAN_QUEUE_NAME },
    { binding: 'PAYMENT_EVENT_QUEUE', queue: PAYMENT_EVENT_QUEUE_NAME },
  ]);

  // Set equality in both directions: a producer binding the code sends through
  // but the overlay omits would fail to deploy at runtime, and an overlay
  // producer nothing sends to would be dead config. The scan covers every
  // non-test source under apps/saas/app and apps/saas/lib, so a producer added
  // outside the lifecycle module (the form the old guard missed) reds here.
  const sentBindings = [...new Set(uses.map((use) => use.binding))].sort();
  expect(sentBindings).toEqual(
    rendered.queues.producers.map((producer) => producer.binding).sort(),
  );

  // Pin the two call sites that are not on the lifecycle Cron path, including
  // their alias spelling (`const queue = ctx.env.<BINDING>` … `queue.send(…)`).
  const byFile = new Map<string, string[]>();
  for (const use of uses) {
    const bindings = byFile.get(use.file) ?? [];
    if (!bindings.includes(use.binding)) bindings.push(use.binding);
    byFile.set(use.file, bindings);
  }
  for (const source of PINNED_PRODUCER_SOURCES) {
    expect(byFile.get(source), `${source} must keep its env queue producer`).toBeDefined();
  }
  expect(byFile.get('apps/saas/app/route-logic/upload.ts')?.sort()).toEqual([
    'ATTACHMENT_SCAN_QUEUE',
  ]);
  expect(byFile.get('apps/saas/app/routes/api/stripe-webhook.ts')?.sort()).toEqual([
    'PAYMENT_EVENT_QUEUE',
  ]);
  // The lifecycle Cron path keeps its direct `env.<binding>.send(…)` spelling.
  expect(byFile.get('apps/saas/lib/cloudflare-lifecycle.ts')?.sort()).toEqual([
    'ATTACHMENT_SCAN_QUEUE',
    'PAYMENT_EVENT_QUEUE',
  ]);
});

test('consumers are the queues the application handler dispatches', async () => {
  const rendered = await overlay();
  const handlers = await HANDLERS_SOURCE;

  // The handler compares `batch.queue` against the code constants; resolve
  // those names to the values the overlay provisions.
  const handlerConstants = new Map<string, string>([
    ['ATTACHMENT_SCAN_QUEUE_NAME', ATTACHMENT_SCAN_QUEUE_NAME],
    ['ATTACHMENT_SCAN_DLQ_NAME', ATTACHMENT_SCAN_DLQ_NAME],
    ['PAYMENT_EVENT_QUEUE_NAME', PAYMENT_EVENT_QUEUE_NAME],
    ['PAYMENT_EVENT_DLQ_NAME', PAYMENT_EVENT_DLQ_NAME],
  ]);
  for (const [constant, queueName] of handlerConstants) {
    expect(handlers, `handler must dispatch ${queueName}`).toContain(constant);
    expect(CONSUMED_QUEUES.has(queueName)).toBe(true);
  }
  expect(rendered.queues.consumers.map((consumer) => consumer.queue).sort()).toEqual(
    [...CONSUMED_QUEUES].sort(),
  );
  // Every dispatched queue has a consumer; otherwise its messages expire.
  for (const queue of CONSUMED_QUEUES) {
    expect(rendered.queues.consumers.some((consumer) => consumer.queue === queue)).toBe(true);
  }
});

test('the scanner service binding targets the scanner Worker and its handler call', async () => {
  const { scanner } = await readRepoWranglerSources(repoRoot);
  const rendered = await overlay();
  const lifecycle = await LIFECYCLE_SOURCE;

  expect(rendered.services).toHaveLength(1);
  expect(rendered.services[0]).toEqual({
    binding: SCANNER_SERVICE_BINDING,
    service: scanner.name,
  });
  expect(lifecycle).toContain(`env.${SCANNER_SERVICE_BINDING}.fetch(`);
});

test('the Cron matches the scheduled lifecycle handler', async () => {
  const rendered = await overlay();
  const handlers = await HANDLERS_SOURCE;

  expect(rendered.triggers.crons).toEqual([LIFECYCLE_CRON]);
  expect(handlers).toContain('scheduled(');
  expect(handlers).toContain('reconcileLifecycle(env)');
});

test('the two tracked configs stay provider-safe; the overlay is the only async surface', async () => {
  const { base, scanner } = await readRepoWranglerSources(repoRoot);
  for (const [path, config] of [
    [BASE_CONFIG_PATH, base],
    [SCANNER_CONFIG_PATH, scanner],
  ] as const) {
    for (const key of ['queues', 'triggers', 'services'] as const) {
      expect(config[key], `${path} must not hand-write '${key}'`).toBeUndefined();
    }
  }
  // Both configs are still read by the generator; the base names the async
  // entry and the scanner config names the service-binding target.
  expect(base.main).toBe(APPLICATION_ENTRY);
  expect(typeof scanner.name).toBe('string');
});

test('the rendered overlay is deployment input, never a tracked second source', async () => {
  const ignoreFile = await readFile(new URL('../../.gitignore', import.meta.url), 'utf8');
  expect(ignoreFile).toContain('**/.wrangler-async.generated.json');
  expect(ASYNC_OVERLAY_PATH).toBe('apps/saas/.wrangler-async.generated.json');
});

test('referencedQueueNames lists every provider queue once for provisioning', async () => {
  const rendered = await overlay();
  const names = referencedQueueNames(rendered);

  expect(new Set(names).size).toBe(names.length);
  expect([...names].sort()).toEqual(
    [
      ATTACHMENT_SCAN_QUEUE_NAME,
      ATTACHMENT_SCAN_DLQ_NAME,
      ATTACHMENT_SCAN_PERSISTENCE_DLQ_NAME,
      PAYMENT_EVENT_QUEUE_NAME,
      PAYMENT_EVENT_DLQ_NAME,
      PAYMENT_EVENT_PERSISTENCE_DLQ_NAME,
    ].sort(),
  );
  // Producers are provisioned first; the terminal queues are reachable from
  // the DLQ stage, so an operator creating this exact list can deploy.
  expect(names.slice(0, 2)).toEqual([ATTACHMENT_SCAN_QUEUE_NAME, PAYMENT_EVENT_QUEUE_NAME]);
});

test('a base that already carries async bindings or a foreign entry fails closed', async () => {
  const { base, scanner } = await readRepoWranglerSources(repoRoot);

  for (const key of ['queues', 'triggers', 'services'] as const) {
    expect(() => renderAsyncOverlay({ ...base, [key]: {} }, scanner)).toThrow(
      /provider-safe and async-binding-free/,
    );
  }
  expect(() => renderAsyncOverlay({ ...base, main: 'other-entry.ts' }, scanner)).toThrow(
    /application-owned async entry/,
  );
});

test('a scanner config that declares async bindings or an invalid name fails closed', async () => {
  const { base, scanner } = await readRepoWranglerSources(repoRoot);

  for (const key of ['queues', 'triggers', 'services'] as const) {
    expect(() => renderAsyncOverlay(base, { ...scanner, [key]: {} })).toThrow(/async-binding-free/);
  }
  expect(() => renderAsyncOverlay(base, { ...scanner, name: '../escape' })).toThrow(
    /must name the scanner Worker/,
  );
  expect(() => renderAsyncOverlay(base, { ...scanner, name: undefined })).toThrow(
    /must name the scanner Worker/,
  );
});

test('the queue table has no duplicate consumers', async () => {
  const rendered = await overlay();
  const consumers: QueueConsumer[] = rendered.queues.consumers;
  expect(new Set(consumers.map((consumer) => consumer.queue)).size).toBe(consumers.length);
});

const VALID_BASE_SOURCE = '{\n  "name": "temp-saas",\n  "main": "cloudflare-entry.ts"\n}\n';
const VALID_SCANNER_SOURCE = '{\n  "name": "temp-scanner"\n}\n';

/** A temporary repository root holding the two tracked Wrangler sources; a
 * value of `null` omits the file (the missing-source shape). */
async function tempWranglerRoot(files: {
  base?: string | null;
  scanner?: string | null;
}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'wrangler-sources-'));
  await mkdir(join(root, 'apps/saas'), { recursive: true });
  if (files.base !== null) {
    await writeFile(join(root, BASE_CONFIG_PATH), files.base ?? VALID_BASE_SOURCE);
  }
  if (files.scanner !== null) {
    await writeFile(join(root, SCANNER_CONFIG_PATH), files.scanner ?? VALID_SCANNER_SOURCE);
  }
  return root;
}

test('a temporary root with the tracked source shapes renders (the negative controls below are real)', async () => {
  const root = await tempWranglerRoot({});
  const rendered = await renderRepoAsyncOverlay(root);
  expect(rendered.main).toBe(APPLICATION_ENTRY);
  expect(rendered.services).toEqual([
    { binding: SCANNER_SERVICE_BINDING, service: 'temp-scanner' },
  ]);
});

test('a missing or unreadable tracked source fails closed before anything is rendered', async () => {
  // Each negative root carries exactly the file set named here, so the thrown
  // error can only come from the missing/unreadable read path.
  const missingBase = await tempWranglerRoot({ base: null });
  await expect(renderRepoAsyncOverlay(missingBase)).rejects.toThrow(/ENOENT/);
  const missingScanner = await tempWranglerRoot({ scanner: null });
  await expect(renderRepoAsyncOverlay(missingScanner)).rejects.toThrow(/ENOENT/);
});

test.skipIf(process.getuid?.() === 0 || process.platform === 'win32')(
  'a present-but-unreadable tracked source fails closed before anything is rendered',
  async () => {
    // chmod 0 is meaningless to root and to Windows; the guard is skipped there
    // rather than asserting a failure mode the platform cannot produce.
    const unreadable = await tempWranglerRoot({});
    const unreadableBase = join(unreadable, BASE_CONFIG_PATH);
    await chmod(unreadableBase, 0o000);
    try {
      await expect(renderRepoAsyncOverlay(unreadable)).rejects.toThrow(/EACCES|permission denied/);
    } finally {
      // Restore the mode so the temporary directory can be cleaned up.
      await chmod(unreadableBase, 0o644);
    }
  },
);

test('an invalid JSONC or non-object tracked source fails closed with its own diagnostic', async () => {
  // A JSONC parse error names the offending file and never reaches the render.
  const invalidBase = await tempWranglerRoot({ base: '{ "main": }\n' });
  await expect(renderRepoAsyncOverlay(invalidBase)).rejects.toThrow(
    new RegExp(`${BASE_CONFIG_PATH.replace('.', '\\.')} is not valid JSONC`),
  );
  const invalidScanner = await tempWranglerRoot({ scanner: '{ "name": "x", }\n' });
  // A trailing comma is legal JSONC; an unterminated object is not.
  const unterminatedScanner = await tempWranglerRoot({ scanner: '{ "name": "x"\n' });
  await expect(renderRepoAsyncOverlay(unterminatedScanner)).rejects.toThrow(/is not valid JSONC/);
  // `ts.parseConfigFileTextToJson` accepts valid JSONC, so the invalid shape
  // above must be genuinely invalid; this pins that distinction.
  await expect(renderRepoAsyncOverlay(invalidScanner)).resolves.toBeDefined();

  // A syntactically valid source whose root is not an object is refused too.
  // `ts.parseConfigFileTextToJson` already reports the root-shape diagnostic
  // inside its JSONC error (the explicit post-parse guard is a second line of
  // defense if that parser behavior changes), so assert the observable refusal.
  for (const [file, source] of [
    ['base', '[]\n'],
    ['base', 'null\n'],
    ['scanner', '"just-a-string"\n'],
    ['scanner', '42\n'],
  ] as const) {
    const root = await tempWranglerRoot({ [file]: source });
    await expect(renderRepoAsyncOverlay(root), `${file} = ${source.trim()}`).rejects.toThrow(
      /must be an object/,
    );
  }
});

test('a refused render writes NO overlay (the CLI-shaped write boundary)', async () => {
  // The write step is the one the CLI uses; every refusal above happens before
  // it, so a broken source can never leave a partial or stale overlay behind
  // that an operator could deploy.
  const broken = await tempWranglerRoot({ base: '{ "main": }\n' });
  const out = join(broken, ASYNC_OVERLAY_PATH);
  // A previous successful render may already have left an overlay here; the
  // refusal must remove it instead of leaving the stale binding deployable.
  await writeFile(out, '{"stale":"previous-render"}\n');
  await expect(writeAsyncOverlay(broken, ASYNC_OVERLAY_PATH)).rejects.toThrow(/not valid JSONC/);
  await expect(access(out)).rejects.toMatchObject({ code: 'ENOENT' });

  const missing = await tempWranglerRoot({ scanner: null });
  await expect(writeAsyncOverlay(missing, ASYNC_OVERLAY_PATH)).rejects.toThrow(/ENOENT/);
  await expect(access(join(missing, ASYNC_OVERLAY_PATH))).rejects.toMatchObject({
    code: 'ENOENT',
  });

  // The positive path through the SAME boundary replaces any stale overlay
  // atomically with the rendered one.
  const valid = await tempWranglerRoot({});
  const written = join(valid, ASYNC_OVERLAY_PATH);
  await writeFile(written, '{"stale":"previous-render"}\n');
  const { written: target } = await writeAsyncOverlay(valid, ASYNC_OVERLAY_PATH);
  expect(target).toBe(written);
  const onDisk = JSON.parse(await readFile(written, 'utf8')) as AsyncOverlay;
  expect(onDisk).toEqual(await renderRepoAsyncOverlay(valid));
});

test('the README queue creation list is the overlay provisioning list, unordered', async () => {
  const rendered = await overlay();
  const readme = await readFile(new URL('../../apps/saas/README.md', import.meta.url), 'utf8');
  const documented = [...readme.matchAll(/^\s*npx wrangler queues create (\S+)\s*$/gm)].map(
    (match) => match[1]!,
  );

  // The six provider queue names are a hand-written second list in the README;
  // binding it to the generator's own provisioning list keeps an operator from
  // creating a subset (or a renamed queue) by hand.
  expect(documented).toHaveLength(6);
  expect(documented).toEqual([...new Set(documented)]);
  expect([...documented].sort()).toEqual(referencedQueueNames(rendered).sort());
});
