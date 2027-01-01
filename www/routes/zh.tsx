import { trustedHtml } from '@openelement/element';
import HeroIsland from '../components/oe-hero-island.tsx';
import QuoteScope from '../components/oe-quote-scope.tsx';
import QuoteLane from '../components/oe-quote-lane.tsx';
import '../components/oe-lit-quote.ts';
import heroSource from '../components/oe-hero-island.tsx?raw';
import { siteMetrics } from '../.openElement/site-ledger.ts';
import { renderLitQuote } from '../lit/quote-widget-ssr.ts';
import { pageHead, SITE_ORIGIN } from '../head.ts';
import { HERO_CSS_URL } from '../hero-css-url.ts';
import { headerNavItems } from '../navigation.ts';
import { SITE_RELEASE } from '../releases.ts';
import { SiteFooter, SiteHeader } from '../site-html.tsx';
import {
  HomeHero,
  HomeEvidence,
  HomeFeatures,
  HomeLanes,
  HomeWhy,
  HomeNext,
  LitLane,
} from '../home-page.tsx';
import {
  EMPTY_SITE_HIGHLIGHTS,
  INTEROP_CODE,
  highlightedCodeBody,
  renderIslandJsHtml,
  renderLaneCostHtml,
  renderSnapshotHtml,
} from '../site-metrics-format.ts';

export const head = pageHead({
  title: 'openElement — 用浏览器原生能力构建应用',
  lang: 'zh',
  description:
    '用普通 TSX 写零 JS 静态页与原生 Custom Elements 交互岛，配合 HTML 优先的表单、Action、CSRF 与 WinterCG 全栈路由，跨框架可移植。',
  path: '/zh/',
  preloadStyles: [HERO_CSS_URL],
  structuredData: [
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'openElement',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Web',
      description:
        '用普通 TSX 写零 JS 静态页与原生 Custom Elements 交互岛，配合 HTML 优先的表单、Action、CSRF 与 WinterCG 全栈路由，跨框架可移植。',
      url: SITE_ORIGIN + '/zh/',
      softwareVersion: SITE_RELEASE,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    },
  ],
});

export default function Home() {
  const metrics = siteMetrics;
  const hero = metrics.islands.find((island) => island.tag === 'oe-hero-island');
  const source = heroSource.trimEnd();
  const highlights = metrics.highlights ?? EMPTY_SITE_HIGHLIGHTS;
  const props = {
    lang: 'zh',
    path: '/zh/',
    alternate: '/',
    headerItems: headerNavItems('zh', '/zh/'),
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
  return (
    <div class='oe-shell flex min-h-dvh flex-col bg-background text-foreground'>
      <a class='skip-link' href='#main-content'>
        {'跳到正文'}
      </a>
      <SiteHeader {...props} />
      <main id='main-content' class='flex-1' tabindex='-1'>
        <HomeHero {...props}>
          <HeroIsland lang='zh' hydrate='load' />
        </HomeHero>
        <HomeEvidence {...props} />
        <HomeFeatures {...props} />
        <HomeLanes {...props}>
          <QuoteScope hydrate='load'>
            <QuoteLane price={24} lang='zh' hydrate='visible' />
            <LitLane {...props} />
          </QuoteScope>
        </HomeLanes>
        <HomeWhy {...props} />
        <HomeNext {...props} />
      </main>
      <SiteFooter {...props} />
    </div>
  );
}
