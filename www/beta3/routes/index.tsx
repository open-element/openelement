import { trustedHtml } from '@openelement/element';
import HomePage from '../components/home-page.tsx';
import '../components/oe-hero-island.tsx';
import '../components/oe-xray-tabs.tsx';
import '../components/oe-quote-lane.tsx';
import '../components/oe-lit-quote.ts';
import { siteMetrics } from '../.openElement/beta3-ledger.ts';
import { renderLitQuote } from '../lit/quote-widget-ssr.ts';
import { chromeFooterHtml, chromeHeaderHtml } from '../site-html.ts';
import {
  INTEROP_CODE,
  renderIslandJsHtml,
  renderLaneCostHtml,
  renderSnapshotHtml,
} from '../site-metrics-format.ts';

export const head = {
  title: 'OpenElement — Build with the browser',
  lang: 'en',
  description:
    'Build with the browser. 0-JS HTML by default. Compiled Custom Elements where it moves.',
  canonical: 'https://openelement.org/',
  alternates: [{ href: 'https://openelement.org/zh', hreflang: 'zh-CN' }],
};

export default function Home() {
  const metrics = siteMetrics;
  const props = {
    lang: 'en',
    headerHtml: trustedHtml(chromeHeaderHtml('en', '/')),
    footerHtml: trustedHtml(chromeFooterHtml('en')),
    pages: metrics.homepage.pages,
    jsBytes: metrics.homepage.javascriptBytes,
    jsGzip: metrics.homepage.gzipBytes,
    heroHostHtml: metrics.hero.en.hostHtml,
    heroDsdHtml: metrics.hero.en.dsdHtml,
    islandJsHtml: trustedHtml(renderIslandJsHtml(metrics, 'en')),
    laneCostHtml: trustedHtml(renderLaneCostHtml(metrics, 'en')),
    snapshotHtml: trustedHtml(renderSnapshotHtml(metrics, 'en', metrics.hero.en)),
    litHtml: renderLitQuote({ quantity: 3, price: 24, lang: 'en' }),
    interopCode: INTEROP_CODE,
  };
  return <HomePage {...props} />;
}
