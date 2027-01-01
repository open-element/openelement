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
  title: 'OpenElement — 用浏览器原生能力构建应用',
  lang: 'zh',
  description:
    '用普通 TSX 写零 JS 静态页与原生 Custom Elements 交互岛，配合 HTML 优先的表单、Action、CSRF 与 WinterCG 全栈路由，跨框架可移植。',
  path: '/zh/',
});

export default function Home() {
  const metrics = siteMetrics;
  const hero = metrics.islands.find((island) => island.tag === 'oe-hero-island');
  const source = heroSource.trimEnd();
  const highlights = metrics.highlights ?? EMPTY_SITE_HIGHLIGHTS;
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
    heroHostHtml: trustedHtml(
      highlightedCodeBody(highlights.zh.hostHtml, metrics.hero.zh.hostHtml),
    ),
    heroDsdHtml: trustedHtml(highlightedCodeBody(highlights.zh.dsdHtml, metrics.hero.zh.dsdHtml)),
    islandJsHtml: trustedHtml(renderIslandJsHtml(metrics, 'zh')),
    laneCostHtml: trustedHtml(renderLaneCostHtml(metrics, 'zh')),
    snapshotHtml: trustedHtml(renderSnapshotHtml(metrics, 'zh', metrics.hero.zh)),
    litHtml: renderLitQuote({ quantity: 3, price: 24, lang: 'zh' }),
    interopCodeHtml: trustedHtml(highlightedCodeBody(highlights.interopCode, INTEROP_CODE)),
    heroSourceHtml: trustedHtml(highlightedCodeBody(highlights.heroSource, source)),
    heroSourceLines: source.split('\n').length,
  };
  return <HomePage {...props} />;
}
