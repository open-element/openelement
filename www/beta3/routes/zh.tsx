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
  title: 'OpenElement — 用浏览器原生能力构建应用',
  lang: 'zh',
  description:
    '用浏览器原生 Web Components 构建应用。Beta 3 发布 Element、Router 与 Create 三个包；页面以可直接阅读的 HTML 抵达，JavaScript 只在交互处加载。',
  path: '/zh/',
});

export default function Home() {
  const metrics = siteMetrics;
  const hero = metrics.islands.find((island) => island.tag === 'oe-hero-island');
  const source = heroSource.trimEnd();
  const props = {
    lang: 'zh',
    headerHtml: trustedHtml(chromeHeaderHtml('zh', '/zh/')),
    footerHtml: trustedHtml(chromeFooterHtml('zh')),
    pages: metrics.homepage.pages,
    homepageJsRaw: metrics.homepageZhJs.rawBytes,
    homepageJsGzip: metrics.homepageZhJs.gzipBytes,
    initialJsRaw: metrics.homepageZhJs.initialRawBytes,
    initialJsGzip: metrics.homepageZhJs.initialGzipBytes,
    heroChunkRaw: hero?.rawBytes ?? 0,
    heroChunkGzip: hero?.gzipBytes ?? 0,
    heroHostHtml: metrics.hero.zh.hostHtml,
    heroDsdHtml: metrics.hero.zh.dsdHtml,
    islandJsHtml: trustedHtml(renderIslandJsHtml(metrics, 'zh')),
    laneCostHtml: trustedHtml(renderLaneCostHtml(metrics, 'zh')),
    snapshotHtml: trustedHtml(renderSnapshotHtml(metrics, 'zh', metrics.hero.zh)),
    litHtml: renderLitQuote({ quantity: 3, price: 24, lang: 'zh' }),
    interopCode: INTEROP_CODE,
    heroSource: source,
    heroSourceLines: source.split('\n').length,
  };
  return <HomePage {...props} />;
}
