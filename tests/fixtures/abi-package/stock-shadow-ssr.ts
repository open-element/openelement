/** Packed component sheets in a real SSR-generated open or closed shadow host. */
import type { Browser, CDPSession } from 'playwright';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  freePort,
  httpGet,
  must,
  recordRow,
  runStockBuild,
  startDevServer,
  startStaticServer,
  waitFor,
  writeFile,
  type StockApp,
} from './stock-consumer-support.ts';

const MODES = ['open', 'closed'] as const;
type Mode = (typeof MODES)[number];

function writeShadowIsland(app: StockApp, mode: Mode, hostless = false): void {
  const tag = `stock-shadow-ssr-${mode}`;
  const root = mode === 'open' ? 'shadow' : 'closed';
  // A component reference in a dynamic branch compiles for mount, but emits no
  // server renderer. Both shapes use the very same installed Badge and sheets.
  const badge = hostless
    ? '{count.value === 0 ? <Badge text="shadow-0" /> : null}'
    : '<Badge text={`shadow-${count.value}`} />';
  writeFile(
    join(app.root, 'islands', `${tag}.tsx`),
    `import { Badge } from '@acme/leaf-kit/badge';
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: '${root}', ssr: true });
export default function StockShadowSsr() {
  const count = signal(0);
  return <div>
    <button type="button" onClick={() => (count.value = count.value + 1)}>Update</button>
    ${badge}
  </div>;
}
`,
  );
  writeFile(
    join(app.root, 'routes', `${tag}.tsx`),
    `import { definePage } from '@openelement/router';
export function Page() { return <main><${tag}></${tag}></main>; }
export default definePage(Page, { head: { title: 'SSR shadow' } });
`,
  );
}

export function assertDsdLinks(html: string, mode: Mode): string[] {
  const template = html.match(
    new RegExp(`<template shadowrootmode="${mode}"[^>]*>(.*?)</template>`, 's'),
  )?.[1];
  must(template?.includes('shadow-0'), `the ${mode} DSD template must render the packed Badge`);
  const prefix = template?.match(
    /^(?:<link rel="stylesheet" href="[^"]+" data-oe-static-styles\s*\/>)+/,
  )?.[0];
  const links = [...(prefix ?? '').matchAll(/href="([^"]+)"/g)].map((match) => match[1]!);
  must(links.length === 2, `expected two canonical stylesheet links in the ${mode} DSD prefix`);
  for (const [index, link] of links.entries()) {
    must(
      html.split(link).length === 2,
      `the ${mode} page must deliver DSD stylesheet ${index + 1} exactly once`,
    );
  }
  return links;
}

function assertSheetOrder(css: readonly string[]): void {
  must(
    css.every((sheet) => !sheet.includes('@scope')),
    'shadow sheets must ship unscoped',
  );
  must(
    /font-weight:\s*500\b/.test(css[0]!) && /font-weight:\s*600\b/.test(css[1]!),
    'the base package sheet must precede the Badge sheet',
  );
}

/** CDP can inspect the native closed root before the custom element upgrades. */
async function shadowBadge(cdp: CDPSession, tag: string): Promise<number | undefined> {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: tag });
  if (!nodeId) return undefined;
  const { node } = await cdp.send('DOM.describeNode', { nodeId, depth: 1, pierce: true });
  const shadow = node.shadowRoots?.[0];
  if (shadow === undefined) return undefined;
  const badge = await cdp.send('DOM.querySelector', { nodeId: shadow.nodeId, selector: '.badge' });
  if (!badge.nodeId) return undefined;
  return (await cdp.send('DOM.describeNode', { nodeId: badge.nodeId })).node.backendNodeId;
}

async function assertBrowserClaim(browser: Browser, baseUrl: string, mode: Mode): Promise<void> {
  const page = await browser.newPage();
  const cdp = await page.context().newCDPSession(page);
  const tag = `stock-shadow-ssr-${mode}`;
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route('**/client/islands/*.js', async (route) => {
    await promise;
    await route.continue();
  });
  try {
    await page.goto(`${baseUrl}/${tag}`, { waitUntil: 'commit' });
    let badge: number | undefined;
    await waitFor(
      `${mode} native DSD Badge`,
      async () => (badge = await shadowBadge(cdp, tag)) !== undefined,
    );
    const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: badge });
    const inspect = async () =>
      (
        await cdp.send('Runtime.callFunctionOn', {
          objectId: object.objectId,
          functionDeclaration: `function () {
        const root = this.getRootNode();
        return { mode: root.mode, weight: getComputedStyle(this).fontWeight,
          text: this.textContent, links: root.querySelectorAll('link[data-oe-static-styles]').length,
          adopted: root.adoptedStyleSheets.length };
      }`,
          returnByValue: true,
        })
      ).result.value;
    await waitFor(
      `${mode} DSD stylesheet before claim`,
      async () => (await inspect()).weight === '600',
    );
    must(
      await page.evaluate((hostTag) => customElements.get(hostTag) === undefined, tag),
      `the ${mode} host must still be unregistered at the first-frame check`,
    );
    const before = await inspect();
    must(
      before.mode === mode &&
        before.text === 'shadow-0' &&
        before.links === 2 &&
        before.adopted === 0,
      `the ${mode} initial frame must have only the two authored package links`,
    );
    resolve();
    await page.waitForFunction((hostTag) => customElements.get(hostTag) !== undefined, tag);
    await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: "function () { this.getRootNode().querySelector('button').click(); }",
    });
    await waitFor(
      `${mode} claimed Badge update`,
      async () => (await inspect()).text === 'shadow-1',
    );
    const after = await inspect();
    must(
      (await shadowBadge(cdp, tag)) === badge &&
        after.weight === '600' &&
        after.links === 2 &&
        after.adopted === 0,
      `the ${mode} claim must preserve the SSR Badge node and canonical links without duplicates`,
    );
    recordRow(
      `I3-shadow-ssr-${mode}-claim`,
      'DSD first frame and retained, styled Badge after claim',
      '600 weight before claim and after update; two marked links, no adopted duplicate',
      'PASS',
    );
  } finally {
    resolve();
    await page.close();
  }
}

export async function runStockShadowSsrRows(app: StockApp): Promise<void> {
  try {
    for (const mode of MODES) writeShadowIsland(app, mode);
    const outcome = runStockBuild(app.root);
    must(outcome.ok, 'the packed open and closed SSR hosts must build', () => outcome.output);
    for (const mode of MODES) {
      const html = readFileSync(
        join(app.root, 'dist-public', `stock-shadow-ssr-${mode}`, 'index.html'),
        'utf8',
      );
      const links = assertDsdLinks(html, mode);
      assertSheetOrder(
        links.map((link) => readFileSync(join(app.root, 'dist-public', link), 'utf8')),
      );
      recordRow(
        `I3-shadow-ssr-${mode}-html`,
        'two canonical DSD links in package order',
        links.join(', '),
        'PASS',
      );
    }

    const { chromium } = await import('playwright');
    const browser = await chromium.launch();
    const staticServer = await startStaticServer(join(app.root, 'dist-public'), await freePort());
    try {
      for (const mode of MODES) await assertBrowserClaim(browser, staticServer.url, mode);
    } finally {
      await Promise.all([browser.close(), staticServer.close()]);
    }

    const port = await freePort();
    const dev = startDevServer(app.root, port);
    try {
      const baseUrl = `http://127.0.0.1:${port}`;
      await waitFor(
        'packed DSD dev server',
        async () => (await httpGet(`${baseUrl}/stock-shadow-ssr-open`)).status === 200,
      );
      for (const mode of MODES) {
        const answer = await httpGet(`${baseUrl}/stock-shadow-ssr-${mode}`);
        const links = assertDsdLinks(answer.body, mode);
        const sheets = await Promise.all(links.map((link) => httpGet(`${baseUrl}${link}`)));
        must(
          sheets.every((sheet) => sheet.status === 200),
          `dev ${mode} DSD must link served sheets`,
        );
        assertSheetOrder(sheets.map((sheet) => sheet.body));
        recordRow(
          `I3-shadow-ssr-${mode}-dev`,
          'ordered DSD links on the dev response',
          'both unscoped package sheets return HTTP 200',
          'PASS',
        );
      }
    } finally {
      await dev.stop();
    }

    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    rmSync(join(app.root, 'dist-public'), { recursive: true, force: true });
    writeShadowIsland(app, 'open', true);
    const hostless = runStockBuild(app.root);
    const code = 'OE_ISLAND_STYLE_SHADOW_UNWIRED';
    must(
      !hostless.ok &&
        hostless.output.includes(code) &&
        !existsSync(join(app.root, 'dist/client')) &&
        !existsSync(join(app.root, 'dist-public')),
      `a packed shadow island with no host producer must fail with ${code}`,
      () => hostless.output,
    );
    recordRow(
      'I3-negative-shadow-no-producer',
      code,
      code,
      'PASS',
      'build failed before publication',
    );
  } finally {
    for (const mode of MODES) {
      const tag = `stock-shadow-ssr-${mode}`;
      rmSync(join(app.root, 'islands', `${tag}.tsx`), { force: true });
      rmSync(join(app.root, 'routes', `${tag}.tsx`), { force: true });
    }
  }
}
