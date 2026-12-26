import { visit } from 'unist-util-visit';
import { toHtml } from 'hast-util-to-html';

const CUSTOM_ELEMENT_TAG = /^[a-z][a-z0-9._]*-[a-z0-9._-]+$/;
const SAFE_ASSET_PATH = /^\/[a-zA-Z0-9._/-]+\.(?:js|mjs|css)$/;

export interface OrosIslandDefinition {
  /** Valid custom element tag name containing a hyphen (e.g. 'wa-callout', 'my-counter'). */
  tag: string;
  /**
   * Optional build-time SSR renderer (for example wrapping `@openelement/router/lit`
   * `renderElement` or Element SSR) returning full HTML / Declarative Shadow DOM.
   */
  render?: (attrs: Record<string, string>, innerHtml: string) => string | Promise<string>;
  /**
   * Optional client module URL (root-relative `.js`/`.mjs` under `base`) loaded
   * ONLY on pages whose HTML contains `<tag>`.
   */
  script?: string;
  /**
   * Optional external stylesheet URL (root-relative `.css` under `base`) linked
   * ONLY on pages whose HTML contains `<tag>` (strict-CSP friendly).
   */
  stylesheet?: string;
}

/** Validate declared heterogeneous islands before build/sanitization. */
export function validateIslands(
  islands: readonly OrosIslandDefinition[] = [],
  base = '/',
): readonly OrosIslandDefinition[] {
  const seen = new Set<string>();
  for (const island of islands) {
    if (!island || typeof island.tag !== 'string' || !CUSTOM_ELEMENT_TAG.test(island.tag)) {
      throw Error(`Oros: invalid custom element island tag ${JSON.stringify(island?.tag)}`);
    }
    if (seen.has(island.tag)) {
      throw Error(`Oros: duplicate island tag <${island.tag}>`);
    }
    seen.add(island.tag);
    if (island.render !== undefined && typeof island.render !== 'function') {
      throw Error(`Oros: island <${island.tag}> render must be a function`);
    }
    for (const [kind, url] of [
      ['script', island.script],
      ['stylesheet', island.stylesheet],
    ] as const) {
      if (url === undefined) continue;
      if (
        typeof url !== 'string' ||
        !url.startsWith(base) ||
        url.includes('..') ||
        url.includes('//') ||
        !SAFE_ASSET_PATH.test(url)
      ) {
        throw Error(`Oros: island <${island.tag}> invalid ${kind} path ${JSON.stringify(url)}`);
      }
    }
  }
  return islands;
}

function hastPropertiesToAttrs(properties: Record<string, unknown> = {}): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined || value === null || value === false) continue;
    const attrName =
      key === 'className'
        ? 'class'
        : key === 'htmlFor'
          ? 'for'
          : key.replace(/[A-Z]/g, (ch) => '-' + ch.toLowerCase());
    if (/^on/i.test(attrName)) continue;
    if (value === true) attrs[attrName] = '';
    else if (Array.isArray(value)) attrs[attrName] = value.map(String).join(' ');
    else attrs[attrName] = String(value);
  }
  return attrs;
}

/**
 * Expand declared custom elements in a HAST tree using their build-time `render`
 * functions (e.g. Lit T2 DSD SSR or Element SSR). Returns true if any raw DSD/HTML
 * nodes were emitted into the tree.
 */
export async function expandIslandsInTree(
  tree: unknown,
  islands: readonly OrosIslandDefinition[] = [],
): Promise<boolean> {
  const renderers = new Map<string, NonNullable<OrosIslandDefinition['render']>>();
  for (const island of islands) {
    if (island.render) renderers.set(island.tag, island.render);
  }
  if (renderers.size === 0) return false;

  const targets: Array<{
    node: Record<string, unknown>;
    render: NonNullable<OrosIslandDefinition['render']>;
  }> = [];
  visit(tree as never, 'element', (node: Record<string, unknown>) => {
    const tag = typeof node.tagName === 'string' ? node.tagName.toLowerCase() : '';
    const render = renderers.get(tag);
    if (render) targets.push({ node, render });
  });

  if (targets.length === 0) return false;
  for (const { node, render } of targets) {
    const attrs = hastPropertiesToAttrs(node.properties as Record<string, unknown> | undefined);
    const innerHtml = toHtml({ type: 'root', children: (node.children as never[]) ?? [] });
    const rendered = await render(attrs, innerHtml);
    Object.assign(node, {
      type: 'raw',
      value: rendered,
      children: [],
      data: {
        orosIsland: true,
        lightChildren: node.children,
      },
    });
  }
  return true;
}

/**
 * Clone a HAST tree and strip Declarative Shadow DOM `<template shadowrootmode=...>`
 * boilerplate while preserving semantic Light DOM children for `oros manual`
 * (`agent-docs.json`) and offline Markdown extraction.
 */
export function stripDeclarativeShadowDom<T>(tree: T): T {
  const cloned = structuredClone(tree);
  const cleanChildren = (children: unknown[]): unknown[] => {
    const out: unknown[] = [];
    for (const child of children) {
      if (!child || typeof child !== 'object') {
        out.push(child);
        continue;
      }
      const node = child as Record<string, unknown>;
      // Expanded raw island nodes retain their semantic Light DOM children for manual extraction.
      const data = node.data as { orosIsland?: boolean; lightChildren?: unknown[] } | undefined;
      if (node.type === 'raw' && data?.orosIsland && Array.isArray(data.lightChildren)) {
        out.push(...cleanChildren(data.lightChildren));
        continue;
      }
      if (
        node.type === 'element' &&
        node.tagName === 'template' &&
        node.properties &&
        typeof node.properties === 'object' &&
        ('shadowrootmode' in node.properties || 'shadowRootMode' in node.properties)
      ) {
        continue;
      }
      if (Array.isArray(node.children)) {
        node.children = cleanChildren(node.children);
      }
      out.push(node);
    }
    return out;
  };
  if (
    cloned &&
    typeof cloned === 'object' &&
    Array.isArray((cloned as Record<string, unknown>).children)
  ) {
    (cloned as Record<string, unknown>).children = cleanChildren(
      (cloned as Record<string, unknown>).children as unknown[],
    );
  }
  return cloned;
}

/**
 * Scan serialized page HTML and return ONLY the declared islands actually present
 * on that page, preserving 0 B extra JS/CSS on pages without custom elements.
 */
export function collectUsedIslands(
  html: string,
  islands: readonly OrosIslandDefinition[] = [],
): OrosIslandDefinition[] {
  if (!html || islands.length === 0) return [];
  const used: OrosIslandDefinition[] = [];
  for (const island of islands) {
    const pattern = new RegExp(`<${island.tag}(?=[\\s/>])`, 'i');
    if (pattern.test(html)) used.push(island);
  }
  return used;
}
