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
  title: 'OpenElement — 顺应浏览器而建',
  lang: 'zh',
  description: '顺应浏览器而建。默认输出 0-JS HTML，仅在交互处编译为原生 Custom Element。',
  canonical: 'https://openelement.org/zh',
  alternates: [{ href: 'https://openelement.org/', hreflang: 'en' }],
};

export default function Home() {
  const metrics = siteMetrics;
  const props = {
    lang: 'zh',
    headerHtml: trustedHtml(chromeHeaderHtml('zh', '/zh')),
    footerHtml: trustedHtml(chromeFooterHtml('zh')),
    pages: metrics.homepage.pages,
    jsBytes: metrics.homepageZh.javascriptBytes,
    jsGzip: metrics.homepageZh.gzipBytes,
    heroHostHtml: metrics.hero.zh.hostHtml,
    heroDsdHtml: metrics.hero.zh.dsdHtml,
    islandJsHtml: trustedHtml(renderIslandJsHtml(metrics, 'zh')),
    laneCostHtml: trustedHtml(renderLaneCostHtml(metrics, 'zh')),
    snapshotHtml: trustedHtml(renderSnapshotHtml(metrics, 'zh', metrics.hero.zh)),
    litHtml: renderLitQuote({ quantity: 3, price: 24, lang: 'zh' }),
    interopCode: INTEROP_CODE,
  };
  return <HomePage {...props} />;
}
