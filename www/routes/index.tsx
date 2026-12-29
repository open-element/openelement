import { trustedHtml } from '@openelement/element';
import HomePage from '../components/home-page.tsx';
import '../components/oe-hero-island.tsx';
import '../components/oe-xray-tabs.tsx';
import '../components/oe-quote-lane.tsx';
import '../components/oe-lit-quote.ts';
import heroSource from '../components/oe-hero-island.tsx?raw';
import { siteMetrics } from '../.openElement/site-ledger.ts';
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
    'Write ordinary TSX for zero-JS static pages, native Custom Elements islands, HTML-first forms and WinterCG full-stack routes — portable across frameworks.',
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
    examples: [
      {
        name: 'order-editor',
        title: 'Order editor',
        note: 'Two islands sharing pricing and context, with a native form that still submits without JS.',
        href: '/examples/#order-editor',
        github: 'https://github.com/open-element/openelement/tree/main/examples/order-editor',
        detailsLabel: 'Details and local run',
      },
      {
        name: 'worker-orders',
        title: 'Worker orders',
        note: 'Native forms + Supabase policies, deployed to Cloudflare Workers.',
        href: '/examples/#worker-orders',
        github: 'https://github.com/open-element/openelement/tree/main/examples/worker-orders',
        detailsLabel: 'Details and local run',
      },
      {
        name: 'standalone-vite',
        title: 'Standalone Vite',
        note: 'Compile one TSX component to a native Custom Element in any Vite page without Router.',
        href: '/examples/#standalone-vite',
        github: 'https://github.com/open-element/openelement/tree/main/examples/standalone-vite',
        detailsLabel: 'Details and local run',
      },
      {
        name: 'lit-quote',
        title: 'Lit quote / Mixed quote',
        note: 'Server-rendered Lit with progressive hydration, and Native/Lit nesting in both directions.',
        href: '/examples/#lit-quote',
        github: 'https://github.com/open-element/openelement/tree/main/examples/lit-quote',
        detailsLabel: 'Details and local run',
      },
      {
        name: 'cloudbase-orders',
        title: 'CloudBase orders',
        note: 'Order forms, sessions and private attachments on a Node container with one WinterCG boundary.',
        href: '/examples/#cloudbase-orders',
        github: 'https://github.com/open-element/openelement/tree/main/examples/cloudbase-orders',
        detailsLabel: 'Details and local run',
      },
      {
        name: 'quote',
        title: 'Quote',
        note: 'A zero-script read-only page plus an /edit native POST form with validation and no-JS fallback.',
        href: '/examples/#quote',
        github: 'https://github.com/open-element/openelement/tree/main/examples/quote',
        detailsLabel: 'Details and local run',
      },
    ],
  };
  return <HomePage {...props} />;
}
