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
  title: 'openElement — Build with the browser',
  lang: 'en',
  description:
    'Write ordinary TSX for zero-JS static pages, native Custom Elements islands, HTML-first forms and WinterCG full-stack routes — portable across frameworks.',
  path: '/',
  preloadStyles: [HERO_CSS_URL],
  structuredData: [
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'openElement',
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Web',
      description:
        'Write ordinary TSX for zero-JS static pages, native Custom Elements islands, HTML-first forms and WinterCG full-stack routes — portable across frameworks.',
      url: SITE_ORIGIN + '/',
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
    lang: 'en',
    path: '/',
    alternate: '/zh/',
    headerItems: headerNavItems('en', '/'),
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
  return (
    <div class='oe-shell flex min-h-dvh flex-col bg-background text-foreground'>
      <a class='skip-link' href='#main-content'>
        {'Skip to content'}
      </a>
      <SiteHeader {...props} />
      <main id='main-content' class='flex-1' tabindex='-1'>
        <HomeHero {...props}>
          <HeroIsland lang='en' hydrate='load' />
        </HomeHero>
        <HomeEvidence {...props} />
        <HomeFeatures {...props} />
        <HomeLanes {...props}>
          <QuoteScope hydrate='load'>
            <QuoteLane price={24} lang='en' hydrate='visible' />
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
