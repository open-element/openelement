import { trustedHtml } from '@openelement/element';
import HomePage from '../components/home-page.tsx';
import '../components/oe-hero-island.tsx';
import '../components/oe-quote-scope.tsx';
import '../components/oe-quote-lane.tsx';
import '../components/oe-lit-quote.ts';
import heroSource from '../components/oe-hero-island.tsx?raw';
import { siteMetrics } from '../.openElement/site-ledger.ts';
import { renderLitQuote } from '../lit/quote-widget-ssr.ts';
import { pageHead } from '../head.ts';
import { chromeFooterHtml, chromeHeaderHtml } from '../site-html.ts';
import {
  EMPTY_SITE_HIGHLIGHTS,
  INTEROP_CODE,
  highlightedCodeBody,
  renderIslandJsHtml,
  renderLaneCostHtml,
  renderSnapshotHtml,
} from '../site-metrics-format.ts';

export const head = pageHead({
  title: 'OpenElement — Build with the browser',
  lang: 'en',
  description:
    'Write ordinary TSX for zero-JS static pages, native Custom Elements islands, HTML-first forms and WinterCG full-stack routes — portable across frameworks.',
  path: '/',
});

export default function Home() {
  const metrics = siteMetrics;
  const hero = metrics.islands.find((island) => island.tag === 'oe-hero-island');
  const source = heroSource.trimEnd();
  const highlights = metrics.highlights ?? EMPTY_SITE_HIGHLIGHTS;
  const props = {
    lang: 'en',
    headerHtml: trustedHtml(chromeHeaderHtml('en', '/')),
    footerHtml: trustedHtml(chromeFooterHtml('en')),
    pages: metrics.homepage.pages,
    homepageJsRaw: metrics.homepageJs.rawBytes,
    homepageJsGzip: metrics.homepageJs.gzipBytes,
    initialJsRaw: metrics.homepageJs.initialRawBytes,
    initialJsGzip: metrics.homepageJs.initialGzipBytes,
    heroChunkRaw: hero?.rawBytes ?? 0,
    heroChunkGzip: hero?.gzipBytes ?? 0,
    heroHostHtml: trustedHtml(
      highlightedCodeBody(highlights.en.hostHtml, metrics.hero.en.hostHtml),
    ),
    heroDsdHtml: trustedHtml(highlightedCodeBody(highlights.en.dsdHtml, metrics.hero.en.dsdHtml)),
    islandJsHtml: trustedHtml(renderIslandJsHtml(metrics, 'en')),
    laneCostHtml: trustedHtml(renderLaneCostHtml(metrics, 'en')),
    snapshotHtml: trustedHtml(renderSnapshotHtml(metrics, 'en', metrics.hero.en)),
    litHtml: renderLitQuote({ quantity: 3, price: 24, lang: 'en' }),
    interopCodeHtml: trustedHtml(highlightedCodeBody(highlights.interopCode, INTEROP_CODE)),
    heroSourceHtml: trustedHtml(highlightedCodeBody(highlights.heroSource, source)),
    heroSourceLines: source.split('\n').length,
  };
  return <HomePage {...props} />;
}
