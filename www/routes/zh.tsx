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
    examples: [
      {
        name: 'order-editor',
        title: 'Order editor',
        note: '共享定价与 context 的两个交互岛，原生表单无 JS 也能提交。',
        href: '/zh/examples/#order-editor',
        github: 'https://github.com/open-element/openelement/tree/main/examples/order-editor',
        detailsLabel: '说明与运行方式',
      },
      {
        name: 'worker-orders',
        title: 'Worker orders',
        note: '原生表单 + Supabase 策略，直接部署到 Cloudflare Workers。',
        href: '/zh/examples/#worker-orders',
        github: 'https://github.com/open-element/openelement/tree/main/examples/worker-orders',
        detailsLabel: '说明与运行方式',
      },
      {
        name: 'standalone-vite',
        title: 'Standalone Vite',
        note: '不装 Router，把单个 TSX 组件编译成原生 Custom Element 嵌入页面。',
        href: '/zh/examples/#standalone-vite',
        github: 'https://github.com/open-element/openelement/tree/main/examples/standalone-vite',
        detailsLabel: '说明与运行方式',
      },
      {
        name: 'lit-quote',
        title: 'Lit quote / Mixed quote',
        note: 'Lit 服务端渲染 + 渐进水合，以及与原生元素双向嵌套。',
        href: '/zh/examples/#lit-quote',
        github: 'https://github.com/open-element/openelement/tree/main/examples/lit-quote',
        detailsLabel: '说明与运行方式',
      },
      {
        name: 'cloudbase-orders',
        title: 'CloudBase orders',
        note: 'Node 容器里的订单表单、会话与私有附件，复用同一 WinterCG 边界。',
        href: '/zh/examples/#cloudbase-orders',
        github: 'https://github.com/open-element/openelement/tree/main/examples/cloudbase-orders',
        detailsLabel: '说明与运行方式',
      },
      {
        name: 'quote',
        title: 'Quote',
        note: '只读零脚本页面与 /edit 原生 POST 表单、校验和无 JS 降级。',
        href: '/zh/examples/#quote',
        github: 'https://github.com/open-element/openelement/tree/main/examples/quote',
        detailsLabel: '说明与运行方式',
      },
    ],
  };
  return <HomePage {...props} />;
}
