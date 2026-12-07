/**
 * Third-party Web Components qualification — corpus and pure helpers.
 *
 * Extracted from `qualify.ts` (1382 lines) by the Alpha18 size pass: the
 * per-component-kind expectations (admission, SSR form, metadata availability,
 * browser interoperability) and the pure readers that observe them. The
 * harness pipeline and its consumption rule are unchanged.
 */
import { stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escapeRegExp } from '../../../tools/lib/text.ts';
import type { QualifyBrowserName } from '../../lib/qualify-harness/drive-chromium.ts';
import process from 'node:process';

export const repoRoot = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
export const fixtureDir = dirname(fileURLToPath(import.meta.url));
export const PROJECT_NAME = 'third-party-web-components-app';

// Plain package.json ranges for the scaffolded app's dependencies (the
// import-map prefix shapes of the Deno era are gone: the bare package pin
// covers every subpath).
export const THIRD_PARTY_IMPORTS = {
  lit: '3.3.3',
  '@shoelace-style/shoelace': '2.20.1',
  '@material/web': '2.4.1',
  '@microsoft/fast-element': '3.0.2',
  '@ionic/core': '8.8.18',
  // The A3 authoring path. Already a direct dependency of @ionic/core at this
  // exact version, so this pins the copy the app already installs rather than
  // adding one: 0 extra bytes, local and in CI.
  '@stencil/core': '4.43.5',
};

export interface BrowserCapabilityEvidence {
  registered: boolean;
  upgraded: boolean;
  shadowRoot: boolean;
  slotContent: boolean | null;
  attributeProperty: boolean | null;
  eventObserved: boolean | null;
  hydrationSafe: boolean | null;
}

export interface SlotFirstEvidence {
  contentWithoutJs: boolean;
  undefinedStyle: boolean;
  definedStyle: boolean;
  capturedBeforeUpgrade: boolean;
  hostPreserved: boolean;
  identityPreserved: boolean;
}

export interface LateHostEvidence {
  /** Per-creator: the island tag was found AND had upgraded in place. */
  upgraded: Record<string, boolean>;
  /** The closed-root gap, recorded as an observation (never a pass). */
  closedRoot: { hostPresent: boolean; notRegistered: boolean; notUpgraded: boolean };
  /** A declared island this page never hosts: registered, and fetched how often. */
  unused: { registered: boolean; chunkRequests: number };
  /** What the runtime said it gave up on, and under which budget. */
  hostTimeouts: { pending: string[]; attempts: number; elapsedMs: number }[];
  /** Island chunks this page actually requested — the 0-fetch control's floor. */
  islandChunkRequests: number;
}

export interface CorpusExpectation {
  /** Authored light-DOM children surviving SSR for slot-first probes. */
  lightDomChildren: string[];
  /** Whether SSR emits a DSD shadow template directly inside the tag. */
  dsdTemplate: boolean;
  /** Whether the tag carries a data-eid event-binding attribute (never). */
  dataEid: boolean;
  /** Expected admission renderPath, or 'unscanned' when not in the plan. */
  admission: string;
}

export interface CorpusEntry {
  tag: string;
  library: string;
  metadata: 'openelement-config' | 'cem' | 'stencil-collection' | 'none';
  expect: CorpusExpectation;
}

export const CORPUS: CorpusEntry[] = [
  // openElement control: a local island with ssr+dsd — the only fixture tag
  // the admission plan should classify at all.
  {
    tag: 'wc-fixture',
    library: '@openelement/router',
    metadata: 'openelement-config',
    expect: {
      lightDomChildren: [],
      dsdTemplate: true,
      dataEid: false,
      admission: 'ssr+client',
    },
  },
  {
    tag: 'wc-lit-counter',
    library: 'lit',
    metadata: 'none',
    expect: {
      lightDomChildren: ['Lit slot label'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'wc-lit-host',
    library: 'lit',
    metadata: 'none',
    expect: {
      lightDomChildren: [],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'sl-button',
    library: '@shoelace-style/shoelace',
    metadata: 'cem',
    expect: {
      lightDomChildren: ['Shoelace Button'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'sl-switch',
    library: '@shoelace-style/shoelace',
    metadata: 'cem',
    expect: {
      lightDomChildren: ['Shoelace Switch'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'sl-dialog',
    library: '@shoelace-style/shoelace',
    metadata: 'cem',
    expect: {
      lightDomChildren: ['Dialog content'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'md-filled-button',
    library: '@material/web',
    metadata: 'none',
    expect: {
      lightDomChildren: ['Material Button'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'md-outlined-text-field',
    library: '@material/web',
    metadata: 'none',
    expect: {
      lightDomChildren: ['Search'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'md-switch',
    library: '@material/web',
    metadata: 'none',
    expect: {
      lightDomChildren: ['On'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'wc-native-badge',
    library: 'bare-native',
    metadata: 'none',
    expect: {
      lightDomChildren: ['Native badge light child'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'wc-fast-counter',
    library: '@microsoft/fast-element@3.0.2',
    metadata: 'none',
    expect: {
      lightDomChildren: ['FAST slot label'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
  {
    tag: 'ion-button',
    library: '@ionic/core@8.8.18 (Stencil compiled output)',
    metadata: 'stencil-collection',
    expect: {
      lightDomChildren: ['Ionic Stencil Button'],
      dsdTemplate: false,
      dataEid: false,
      admission: 'client-only',
    },
  },
];

export const METADATA_PROBES = [
  {
    library: '@shoelace-style/shoelace@2.20.1',
    path: 'node_modules/@shoelace-style/shoelace/dist/custom-elements.json',
    format: 'cem',
    expected: true,
  },
  {
    library: '@ionic/core@8.8.18',
    path: 'node_modules/@ionic/core/dist/collection/collection-manifest.json',
    format: 'stencil-collection',
    expected: true,
  },
  {
    library: '@microsoft/fast-element@3.0.2',
    path: 'node_modules/@microsoft/fast-element/custom-elements.json',
    format: 'cem',
    expected: false,
  },
  {
    library: '@material/web@2.4.1',
    path: 'node_modules/@material/web/custom-elements.json',
    format: 'cem',
    expected: false,
  },
] as const;

export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** The observed SSR form of one corpus tag in the built output. */
export interface SsrFormObservation {
  tagPresent: boolean;
  lightDomChildren: string[];
  dsdTemplate: boolean;
  dataEid: boolean;
}

/** True when `char` can follow an element name inside its tag (`<name`+char). */
function endsElementName(char: string | undefined): boolean {
  return (
    char === undefined ||
    char === '>' ||
    char === '/' ||
    char === ' ' ||
    char === '\t' ||
    char === '\n' ||
    char === '\r'
  );
}

/**
 * The outer HTML of the FIRST `tag` element, or '' when it is absent or
 * unbalanced. Nested same-tag elements are skipped by depth counting.
 *
 * The light-DOM child pin must be read inside the host it belongs to: a whole
 * document `html.includes(child)` also passes when the same text appears in an
 * unrelated element (another tag's authored child, a heading, the `<noscript>`
 * tail), so the probe would no longer evidence this host's slot-first
 * children. Slicing the balanced host range keeps the pin on the host.
 */
export function hostOuterHtml(html: string, tag: string): string {
  const openPrefix = '<' + tag;
  const closePrefix = '</' + tag;
  let start = -1;
  for (let cursor = 0; start < 0;) {
    const candidate = html.indexOf(openPrefix, cursor);
    // `<tag-other` / `<tags>` share the prefix but are not this host.
    if (candidate < 0) return '';
    if (endsElementName(html[candidate + openPrefix.length])) start = candidate;
    else cursor = candidate + 1;
  }
  let depth = 0;
  for (let cursor = start; cursor < html.length;) {
    const nextOpen = html.indexOf(openPrefix, cursor);
    const nextClose = html.indexOf(closePrefix, cursor);
    if (nextClose >= 0 && (nextOpen < 0 || nextClose < nextOpen)) {
      depth--;
      cursor = nextClose + closePrefix.length;
      if (depth === 0) {
        const end = html.indexOf('>', cursor);
        return html.slice(start, end < 0 ? html.length : end + 1);
      }
      continue;
    }
    if (nextOpen < 0) return '';
    if (!endsElementName(html[nextOpen + openPrefix.length])) {
      cursor = nextOpen + 1;
      continue;
    }
    const close = html.indexOf('>', nextOpen + openPrefix.length);
    if (close < 0) return '';
    // `<tag/>` closes itself; anything else opens a nested host.
    if (html[close - 1] !== '/') depth++;
    cursor = close + 1;
  }
  return '';
}

export function observeSsrForm(html: string, entry: CorpusEntry): SsrFormObservation {
  const openTag = new RegExp(`<${escapeRegExp(entry.tag)}(\\s[^>]*)?>`);
  const match = openTag.exec(html);
  const tagPresent = match !== null;
  const dsdTemplate =
    tagPresent &&
    new RegExp(`<${escapeRegExp(entry.tag)}(\\s[^>]*)?>\\s*<template shadowrootmode`).test(html);
  const dataEid = tagPresent && /\bdata-eid=/.test(match![0]);
  const lightDomChildren = entry.expect.lightDomChildren.filter((child) =>
    hostOuterHtml(html, entry.tag).includes(child),
  );
  return { tagPresent, lightDomChildren, dsdTemplate, dataEid };
}

/**
 * The engines the contract assertions must pass on (owner ruling, G1-5):
 * registration, upgrade, late-host activation, exactly-once and the unused-tag
 * zero-fetch control are contract-level, so a gap in any of them on any engine
 * fails the run. `OPEN_ELEMENT_WC_ENGINES=chromium` is the fast local override;
 * it narrows coverage and must never be set in CI.
 */
export const CONTRACT_ENGINES: readonly QualifyBrowserName[] = ['chromium', 'firefox', 'webkit'];

export function resolveEngines(): QualifyBrowserName[] {
  const raw = process.env.OPEN_ELEMENT_WC_ENGINES;
  if (raw === undefined || raw.trim() === '') return [...CONTRACT_ENGINES];
  const names = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '') as QualifyBrowserName[];
  for (const name of names) {
    if (!CONTRACT_ENGINES.includes(name)) {
      throw new Error(`OPEN_ELEMENT_WC_ENGINES: unknown engine "${name}"`);
    }
  }
  return names.length > 0 ? names : [...CONTRACT_ENGINES];
}
