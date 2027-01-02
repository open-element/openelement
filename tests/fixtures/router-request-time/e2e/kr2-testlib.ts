/**
 * Shared probes for clean-slate island loading, lifecycle and stylesheet
 * delivery on the request-time fixture.
 */
import { islandClientPath, islandEntry, waitForTagsDefined } from './fixture-helpers.ts';
import type { Page } from '@playwright/test';

export const ISLAND_TAGS = ['zag-combobox', 'zag-combobox-light'] as const;
export const GATE_TIMEOUT_MS = 5_000;
export const ATTEMPTS = Number(process.env.KR2_ATTEMPTS ?? 4);

export interface Kr2Record {
  defines: Array<{ tag: string; at: number }>;
  rejects: Array<{ message: string; at: number }>;
  errors: Array<{ message: string; at: number }>;
  cssFetches: Array<{ url: string; at: number }>;
}

export function islandFile(tag: string): string {
  return islandEntry(tag).file;
}

export function islandChunkPath(tag: string): string {
  return islandClientPath(tag);
}

export interface MarkedLinkState {
  href: string | null;
  loaded: boolean;
}

export interface DeliveryState {
  headLinks: MarkedLinkState[];
  shadowA: MarkedLinkState[];
  shadowB: MarkedLinkState[];
  lightShadowRoot: boolean;
  lightHostLinkCount: number;
  runtimeStyleNodes: number;
  inlineFallbacks: number;
  adoptedSheets: { document: number; shadowA: number; shadowB: number };
}

export function deliveryState(page: Page): Promise<DeliveryState> {
  return page.evaluate(() => {
    const linksOf = (root: ParentNode | null | undefined): MarkedLinkState[] =>
      [...(root?.querySelectorAll?.('link[rel="stylesheet"]') ?? [])].map((link) => ({
        href: link.getAttribute('href'),
        loaded: (link as HTMLLinkElement).sheet !== null,
      }));
    const shadowA = document.querySelector('zag-combobox[machine-id="shadow-a"]');
    const shadowB = document.querySelector('zag-combobox[machine-id="shadow-b"]');
    const light = document.querySelector('zag-combobox-light');
    return {
      headLinks: linksOf(document.head),
      shadowA: linksOf(shadowA?.shadowRoot),
      shadowB: linksOf(shadowB?.shadowRoot),
      lightShadowRoot: light?.shadowRoot != null,
      lightHostLinkCount: light
        ? light.querySelectorAll(':scope > link[rel="stylesheet"]').length
        : 0,
      runtimeStyleNodes: document.querySelectorAll('style').length,
      inlineFallbacks: document.querySelectorAll('style[data-oe-static-styles]').length,
      adoptedSheets: {
        document: document.adoptedStyleSheets.length,
        shadowA: shadowA?.shadowRoot?.adoptedStyleSheets.length ?? 0,
        shadowB: shadowB?.shadowRoot?.adoptedStyleSheets.length ?? 0,
      },
    };
  });
}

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

export function lightIslandStyle(page: Page): Promise<LightIslandStyle> {
  return page.evaluate(() => {
    const light = document.querySelector('zag-combobox-light');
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

export function hrefSignature(links: readonly MarkedLinkState[]): string {
  return links.map((link) => link.href).join('|');
}

export async function defineEveryIsland(page: Page): Promise<void> {
  await waitForTagsDefined(page, ISLAND_TAGS, GATE_TIMEOUT_MS);
}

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
