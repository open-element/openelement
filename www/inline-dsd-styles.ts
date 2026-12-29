/**
 * Inline the thin component CSS of first-screen DSD hosts into their
 * `<template shadowrootmode="open">`.
 *
 * The compiler's generated-element lane ships component sheets as external
 * `data-oe-static-styles` links. This site build post-pass moves the same
 * measured bytes into an inline `<style data-oe-static-styles>` inside each
 * DSD template (and drops the duplicate document link) so the first paint never
 * depends on a secondary stylesheet request. The marker keeps the inline node
 * inside the framework's canonical borrowed-style-delivery prefix, which the
 * hydration claim and static-sibling directory parser skip before authored
 * content.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const HOME_PAGES = ['index.html', 'zh/index.html'] as const;
const TEMPLATE = /<template shadowrootmode="open">[\s\S]*?<\/template>/g;
const STATIC_LINK = /<link\b(?=[^>]*\brel="stylesheet")(?=[^>]*\bdata-oe-static-styles\b)[^>]*>/g;

async function readCss(outDir: string, hrefs: readonly string[]): Promise<Map<string, string>> {
  const css = new Map<string, string>();
  for (const href of hrefs) {
    if (!href.startsWith('/') || href.includes('..')) {
      throw new Error(`inline-dsd-styles: expected a root-relative href, got ${href}`);
    }
    const source = await readFile(join(outDir, href.slice(1)), 'utf8');
    if (source.includes('</style')) {
      throw new Error(`inline-dsd-styles: ${href} contains a </style sequence`);
    }
    css.set(href, source);
  }
  return css;
}

export async function inlineDsdStyles(outDir: string): Promise<number> {
  let inlined = 0;
  for (const page of HOME_PAGES) {
    const file = join(outDir, page);
    let html: string;
    try {
      html = await readFile(file, 'utf8');
    } catch {
      continue;
    }
    const hrefs = new Set<string>();
    for (const template of html.match(TEMPLATE) ?? []) {
      for (const link of template.match(STATIC_LINK) ?? []) {
        const href = /\bhref="([^"]+)"/.exec(link)?.[1];
        if (href) hrefs.add(href);
      }
    }
    if (hrefs.size === 0) continue;
    const css = await readCss(outDir, [...hrefs]);
    html = html.replace(TEMPLATE, (template) =>
      template.replace(STATIC_LINK, (link) => {
        const href = /\bhref="([^"]+)"/.exec(link)?.[1];
        const source = href ? css.get(href) : undefined;
        if (!source) return link;
        inlined += 1;
        return `<style data-oe-static-styles>${source.trim()}</style>`;
      }),
    );
    html = html.replace(STATIC_LINK, (link) => {
      const href = /\bhref="([^"]+)"/.exec(link)?.[1];
      return href && css.has(href) ? '' : link;
    });
    await writeFile(file, html);
  }
  return inlined;
}
