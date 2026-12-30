/**
 * Shared fixtures and probes for the KR-2 diagnostic spec family.
 *
 * Extracted from `kr2-diagnostic.spec.ts` (1210 lines) by the Alpha18 size
 * pass: the bounded define gate, the passive recorder, the delivery-state
 * readers and the style-link probes. No test is registered here — the
 * scenario suites own the rows.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import type { BrowserEntryGraphArtifact } from '../../../../packages/router/src/vite/internal/browser-entry-graph-artifact.ts';
import type { Page } from '@playwright/test';

/**
 * Every island the /combobox page HOSTS and therefore activates on load —
 * that page's own set (app/components/page-combobox.tsx: two DSD
 * `zag-combobox` hosts plus one light `zag-combobox-light`), not the app's.
 * The gate below is page-scope (#1544/B2): a tag this page carries no host for
 * is never fetched, so an app-wide list would wait forever on the two islands
 * that belong to other routes. Cross-page coverage is not lost, it lives with
 * the pages that own those hosts — `decoupled-view` in this file's
 * /decoupled case, `live-counter` in live.spec.ts (/form, /live, ...).
 */
export function islandFile(tag: string) {
  const graph: BrowserEntryGraphArtifact = JSON.parse(
    readFileSync(
      new URL('../dist/client/.vite/oe-browser-entry-graph.json', import.meta.url),
      'utf8',
    ),
  );
  const island = graph.islands.find((row) => row.tag === tag);
  if (!island) throw new Error('Missing client island ' + tag);
  return island.chunkFile;
}

export const ISLAND_TAGS = ['zag-combobox-light', 'zag-combobox'];

/**
 * Bounded gate. The healthy define latency on this fixture is tens of
 * milliseconds; five seconds is two orders of magnitude above it, so a tag that
 * misses the gate never defined on this page.
 */
export const GATE_TIMEOUT_MS = 5_000;

/** Navigations per run; the failing spec's own suite performs nine. */
export const ATTEMPTS = Number(process.env.KR2_ATTEMPTS ?? 10);

export interface Kr2Record {
  defines: Array<{ tag: string; at: number }>;
  rejects: Array<{ message: string; at: number }>;
  errors: Array<{ message: string; at: number }>;
  cssFetches: Array<{ url: string; at: number }>;
}

/**
 * The entry chunks' post-fix static shape: registration is decoupled from the
 * style asset. The generated lane delivers every sheet as a parser-declared
 * `<link>` (no island-side adapter fetch exists at all), so nothing at module
 * scope may `await fetch(...)` a style asset — such a chunk would make the
 * island's definition wait on the network again, exactly the KR-2 failure mode
 * the alpha15 S lane removed and the generated lane keeps out.
 */
export function chunkOrderingEvidence(): string[] {
  const dir = join(import.meta.dirname!, '..', 'dist', 'client', 'islands');
  const lines: string[] = [];
  for (const name of readdirSync(dir)
    .filter((entry) => entry.startsWith('island-'))
    .sort()) {
    const text = readFileSync(join(dir, name), 'utf8');
    const awaited = text.indexOf('await fetch(');
    const exported = text.indexOf('export{');
    lines.push(
      `${name}: module-scope style fetch await ${
        awaited === -1 ? 'absent' : `at ${awaited}`
      }, export{ at ${exported} — ` +
        (awaited === -1
          ? 'registration is decoupled from style readiness'
          : 'module evaluation still waits for a style fetch'),
    );
  }
  return lines;
}

/** One marked stylesheet delivery link, read from the tree that declares it. */
export interface MarkedLinkState {
  href: string | null;
  /** True when the browser applied a stylesheet object (`link.sheet !== null`). */
  loaded: boolean;
  rel: string | null;
}

/**
 * The generated lane's style-delivery state across the trees that matter.
 *
 * Delivery is PARSER MARKUP, not runtime state. On /combobox three trees own
 * a sheet:
 *
 *   - the DOCUMENT head declares the nested light island's sheet once (the
 *     route's build-time document-style fact);
 *   - the PAGE's DSD template declares the SAME light sheet once — the runtime
 *     lifted it out of the nested LIGHT child while expanding that child into
 *     this template (F16), and the page producer forwards the runtime
 *     `styleLinks` channel even though the page module declares no styles;
 *   - each nested SHADOW `zag-combobox` host's own template declares only its
 *     own sheet.
 *
 * Nothing is fetched by an adapter, so there is no readiness record to read —
 * the row's assertions are about which tree declares which resource, how
 * often, and whether the runtime ever writes or adopts a substitute.
 */
export interface DeliveryState {
  /** Marked links the DOCUMENT tree declares (head + body; shadow trees excluded). */
  documentLinks: MarkedLinkState[];
  /** Marked links declared in the document HEAD only. */
  headLinks: MarkedLinkState[];
  /**
   * Marked links declared INSIDE the page's shadow tree — the enclosing tree a
   * nested LIGHT island's content lands in. `querySelectorAll` on a ShadowRoot
   * does not cross a nested shadow boundary, so the nested combobox hosts' own
   * template links are absent here.
   */
  pageTemplateLinks: MarkedLinkState[];
  /** The two nested shadow combobox hosts' OWN DSD template links. */
  hostTemplateLinks: { shadowA: MarkedLinkState[]; shadowB: MarkedLinkState[] };
  /** True when the light host's FIRST node is its marked delivery link. */
  lightLeadingLink: boolean;
  /** Runtime-written style nodes anywhere in the document. */
  runtimeNodes: number;
  /** Inline framework style fallbacks (`<style data-oe-static-styles>`). */
  inlineFallbacks: number;
  /** Constructable sheets adopted at runtime, per tree that can own one. */
  adoptedSheets: { document: number; page: number; shadowA: number };
}

/**
 * Read the page's delivery state from the trees that own the sheets. The
 * /combobox light island (`zag-combobox-light`) is a LIGHT-root component
 * nested inside `combobox-page`'s DSD template; the two `zag-combobox` hosts
 * are shadow-root components inside the same template.
 */
export function deliveryState(page: Page): Promise<DeliveryState> {
  return page.evaluate(() => {
    const frame = document.querySelector('combobox-page')?.shadowRoot;
    const shadowA = frame?.querySelector('zag-combobox[machine-id="shadow-a"]');
    const shadowB = frame?.querySelector('zag-combobox[machine-id="shadow-b"]');
    const light = frame?.querySelector('zag-combobox-light');
    const linksOf = (root: ParentNode | null | undefined): MarkedLinkState[] =>
      [...(root?.querySelectorAll?.('link[data-oe-static-styles]') ?? [])].map((link) => ({
        href: link.getAttribute('href'),
        loaded: (link as HTMLLinkElement).sheet !== null,
        rel: link.getAttribute('rel'),
      }));
    const first = light?.firstChild;
    return {
      documentLinks: linksOf(document),
      headLinks: linksOf(document.head),
      pageTemplateLinks: linksOf(frame),
      hostTemplateLinks: {
        shadowA: linksOf(shadowA?.shadowRoot),
        shadowB: linksOf(shadowB?.shadowRoot),
      },
      lightLeadingLink:
        !!first &&
        first.nodeType === 1 &&
        (first as Element).tagName.toLowerCase() === 'link' &&
        (first as Element).hasAttribute('data-oe-static-styles'),
      runtimeNodes: document.querySelectorAll('style[data-open-element-compiled-style]').length,
      inlineFallbacks: document.querySelectorAll('style[data-oe-static-styles]').length,
      adoptedSheets: {
        document: document.adoptedStyleSheets.length,
        page: frame?.adoptedStyleSheets.length ?? 0,
        shadowA: shadowA?.shadowRoot?.adoptedStyleSheets.length ?? 0,
      },
    };
  });
}

/**
 * The computed rules the nested light island's own sheet applies INSIDE the
 * page's shadow tree. These are the fixture's authored declarations
 * (`app/components/zag-combobox.css`), not a restatement of the sheet:
 * `.zag-combobox-light { font-family: system-ui, sans-serif }`,
 * `.zag-combobox-label { font-size: 14px; color: #495057 }`,
 * `.zag-combobox-input { padding: 8px 12px; border: 1px solid #dee2e6;
 * border-radius: 6px }`. With no sheet inside the page's shadow tree the
 * browser falls back to Times / 16px / 1px 2px / 2px / 0px (measured pre-fix),
 * so these values ARE the proof that the lifted link crossed the shadow
 * boundary.
 */
export const LIGHT_ISLAND_STYLED = {
  rootFont: 'system-ui, sans-serif',
  labelFontSize: '14px',
  labelColor: 'rgb(73, 80, 87)',
  inputPadding: '8px 12px',
  inputBorderWidth: '1px',
  inputBorderRadius: '6px',
} as const;

export interface LightIslandStyle {
  rootFont: string | null;
  labelFontSize: string | null;
  labelColor: string | null;
  inputPadding: string | null;
  inputBorderWidth: string | null;
  inputBorderRadius: string | null;
}

/** Read the computed style of the nested light island's own content. */
export function lightIslandStyle(page: Page): Promise<LightIslandStyle> {
  return page.evaluate(() => {
    const light = document
      .querySelector('combobox-page')
      ?.shadowRoot?.querySelector('zag-combobox-light');
    const root = light?.firstElementChild;
    const label = light?.querySelector('label[data-part="label"]');
    const input = light?.querySelector('input[data-part="input"]');
    return {
      rootFont: root ? getComputedStyle(root).fontFamily : null,
      labelFontSize: label ? getComputedStyle(label).fontSize : null,
      labelColor: label ? getComputedStyle(label).color : null,
      inputPadding: input ? getComputedStyle(input).padding : null,
      inputBorderWidth: input ? getComputedStyle(input).borderTopWidth : null,
      inputBorderRadius: input ? getComputedStyle(input).borderTopLeftRadius : null,
    };
  });
}

/** The declared hrefs of one tree, in document order (cross-tree delivery order). */
export function hrefSignature(links: readonly MarkedLinkState[]): string {
  return links.map((link) => link.href).join('|');
}

/** Bounded gate: every load-strategy island tag on the page must define. */
export async function defineEveryIsland(page: Page): Promise<void> {
  await page.waitForFunction(
    async (tags: string[]) => {
      // A registry update can complete without a frame for Playwright's default polling.
      await Promise.all(tags.map((tag) => customElements.whenDefined(tag)));
      if (!tags.every((tag) => customElements.get(tag) !== undefined)) {
        throw new Error('An island definition was missing after whenDefined resolved');
      }
      return true;
    },
    ISLAND_TAGS,
    { timeout: GATE_TIMEOUT_MS },
  );
}

/**
 * Wait until a PAGE ROOT has finished its claim.
 *
 * A page root is an idle-strategy generated host: its SSR markup carries the
 * `data-oe-prop-seed` transport attribute and the claim consumes it on connect.
 * A row that MUTATES the page's claimed shadow tree (remove / re-append an
 * island, clear an activated root) must do so on a fully claimed page, otherwise
 * the mutation races the idle claim and the claim then legitimately reports the
 * position it expected (`OEIR_LEAF_CLAIM_MISMATCH: expected element … at
 * /0/2/0`) — a property of mutating server markup before it is adopted, not of
 * the row's subject.
 */
export async function waitForPageClaim(page: Page, tag: string): Promise<void> {
  await page.waitForFunction(
    (pageTag: string) => {
      const host = document.querySelector(pageTag);
      return host !== null && !host.hasAttribute('data-oe-prop-seed');
    },
    tag,
    { timeout: GATE_TIMEOUT_MS },
  );
}

/** The init-script record `installRecorder` publishes on the page. */
export function readRecorder(page: Page): Promise<Kr2Record> {
  return page.evaluate(() => (globalThis as unknown as { __kr2: Kr2Record }).__kr2);
}

export async function installRecorder(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const record = { defines: [], rejects: [], errors: [], cssFetches: [] } as Kr2Record;
    (globalThis as unknown as { __kr2: Kr2Record }).__kr2 = record;
    const define = customElements.define.bind(customElements);
    customElements.define = ((
      name: string,
      ctor: CustomElementConstructor,
      options?: ElementDefinitionOptions,
    ) => {
      record.defines.push({ tag: name, at: Math.round(performance.now()) });
      return define(name, ctor, options);
    }) as typeof customElements.define;
    addEventListener('unhandledrejection', (event) => {
      const reason = (event as PromiseRejectionEvent).reason as { message?: string } | undefined;
      record.rejects.push({
        message: String(reason?.message ?? reason),
        at: Math.round(performance.now()),
      });
    });
    addEventListener('error', (event) => {
      record.errors.push({
        message: (event as ErrorEvent).message,
        at: Math.round(performance.now()),
      });
    });
    const originalFetch = globalThis.fetch.bind(globalThis);
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('.css')) record.cssFetches.push({ url, at: Math.round(performance.now()) });
      return originalFetch(input, init);
    }) as typeof fetch;
  });
}

/** Stage evidence for one failed attempt; observation only, after the loss. */
export async function gatherFailureEvidence(page: Page): Promise<string> {
  const evidence = await page.evaluate(
    async ({ tags, file }) => {
      const record = (globalThis as unknown as { __kr2: Kr2Record }).__kr2;
      const resources = performance
        .getEntriesByType('resource')
        .filter((entry) => entry.name.includes('/client/'))
        .map((raw) => {
          const entry = raw as PerformanceResourceTiming;
          return {
            url: entry.name,
            file: entry.name.split('/').pop() as string,
            start: Math.round(entry.startTime),
            end: Math.round(entry.responseEnd),
          };
        });
      // Post-mortem only: the race is already lost, so re-reading the same module
      // cannot mask anything. It separates "never evaluates" from "read too early".
      const readNamespace = async (url: string | undefined) => {
        if (url === undefined) return 'resource never requested';
        try {
          const namespace = (await import(/* @vite-ignore */ url)) as Record<string, unknown>;
          return `resolved, default=${typeof namespace.default}`;
        } catch (error) {
          return `rejected: ${String((error as Error)?.message ?? error)}`;
        }
      };
      const wrapper = resources.find(
        (entry) => entry.file.startsWith('zag-combobox-') && entry.file.endsWith('.js'),
      );
      const islandChunk = resources.find((entry) => entry.url.endsWith('/client/' + file));
      return {
        record,
        resources,
        stillMissing: tags.filter((tag) => customElements.get(tag) === undefined),
        wrapperRead: await readNamespace(wrapper?.url),
        islandChunkRead: await readNamespace(islandChunk?.url),
      };
    },
    { tags: ISLAND_TAGS, file: islandFile('zag-combobox') },
  );

  const styleAsset = evidence.resources.find((entry) => entry.file.endsWith('.css'));
  const firstReject = evidence.record.rejects[0];
  const firstDefine = evidence.record.defines[0];
  return [
    `never defined: ${evidence.stillMissing.join(', ')}`,
    `first loader rejection: ${
      firstReject ? `${firstReject.message} @${firstReject.at}ms` : '(none recorded)'
    }`,
    `uncaught errors: ${evidence.record.errors.length}`,
    `define calls: ${
      evidence.record.defines.map((entry) => `${entry.tag}@${entry.at}ms`).join(', ') || '(none)'
    }`,
    `style asset fetch: ${
      styleAsset
        ? `start ${styleAsset.start}ms, responseEnd ${styleAsset.end}ms`
        : '(never requested)'
    }`,
    `readBeforeStyleSettled: ${
      firstReject !== undefined && styleAsset !== undefined
        ? `${firstReject.at < styleAsset.end ? 'yes' : 'no'} (reject ${firstReject.at}ms vs style responseEnd ${styleAsset.end}ms)`
        : 'unknown (no rejection or no style request)'
    }`,
    `post-mortem wrapper read: ${evidence.wrapperRead}`,
    `post-mortem island chunk read: ${evidence.islandChunkRead}`,
    `module timeline: ${evidence.resources
      .map((entry) => `${entry.file}[${entry.start}..${entry.end}]`)
      .join(' ')}`,
    `first define before first rejection: ${
      firstDefine !== undefined && firstReject !== undefined
        ? firstDefine.at < firstReject.at
        : 'n/a'
    }`,
  ].join('\n    ');
}
