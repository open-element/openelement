import { trustedHtml } from '@openelement/element';
import HomePage from '../components/home-page.tsx';
import '../components/oe-hero-island.tsx';
import '../components/oe-xray-tabs.tsx';
import '../components/oe-quote-lane.tsx';
import '../components/oe-lit-quote.ts';
import heroSource from '../components/oe-hero-island.tsx?raw';
import { siteMetrics } from '../.openElement/beta3-ledger.ts';
import { renderLitQuote } from '../lit/quote-widget-ssr.ts';
import { pageHead } from '../head.ts';
import { chromeFooterHtml, chromeHeaderHtml } from '../site-html.ts';
import {
  INTEROP_CODE,
  renderIslandJsHtml,
  renderLaneCostHtml,
  renderSnapshotHtml,
} from '../site-metrics-format.ts';

export const head = pageHead({
  title: 'OpenElement — Build with the browser',
  lang: 'en',
  description:
    'Build apps with native Web Components. Beta 3 ships Element, Router and Create; pages arrive as ready-to-read HTML and JavaScript loads only where users interact.',
  path: '/',
});

export default function Home() {
  const metrics = siteMetrics;
  const hero = metrics.islands.find((island) => island.tag === 'oe-hero-island');
  const source = heroSource.trimEnd();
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
    heroHostHtml: metrics.hero.en.hostHtml,
    heroDsdHtml: metrics.hero.en.dsdHtml,
    islandJsHtml: trustedHtml(renderIslandJsHtml(metrics, 'en')),
    laneCostHtml: trustedHtml(renderLaneCostHtml(metrics, 'en')),
    snapshotHtml: trustedHtml(renderSnapshotHtml(metrics, 'en', metrics.hero.en)),
    litHtml: renderLitQuote({ quantity: 3, price: 24, lang: 'en' }),
    interopCode: INTEROP_CODE,
    heroSource: source,
    heroSourceLines: source.split('\n').length,
  };
  return <HomePage {...props} />;
}
