/**
 * Build-time Shiki highlighting for the homepage's code excerpts.
 *
 * Runs only in Node while measuring/seeding the ledger; the routes read the
 * persisted HTML strings synchronously, so neither Shiki nor the highlighter
 * enters the browser graph.
 */
import { readFile } from 'node:fs/promises';
import { createCodeHighlighter } from '@openelement/oros/highlight';
import type { HeroSnippet, SiteHighlights } from './site-metrics-format.ts';

const heroSourceUrl = new URL('./components/oe-hero-island.tsx', import.meta.url);

export async function readHeroSource(): Promise<string> {
  return (await readFile(heroSourceUrl, 'utf8')).trimEnd();
}

export async function highlightSiteCode(input: {
  readonly hero: { readonly en: HeroSnippet; readonly zh: HeroSnippet };
  readonly heroSource: string;
  readonly interopCode: string;
}): Promise<SiteHighlights> {
  const highlighter = await createCodeHighlighter(['html', 'tsx', 'ts']);
  try {
    const render = (code: string, lang: 'html' | 'tsx' | 'ts'): string =>
      code ? highlighter.render(code, lang) : '';
    return {
      en: {
        hostHtml: render(input.hero.en.hostHtml, 'html'),
        dsdHtml: render(input.hero.en.dsdHtml, 'html'),
      },
      zh: {
        hostHtml: render(input.hero.zh.hostHtml, 'html'),
        dsdHtml: render(input.hero.zh.dsdHtml, 'html'),
      },
      heroSource: render(input.heroSource, 'tsx'),
      interopCode: render(input.interopCode, 'ts'),
    };
  } finally {
    highlighter.dispose();
  }
}
