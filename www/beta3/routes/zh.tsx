import componentExample from '../examples/counter.tsx?raw';
import routeExample from '../examples/route.tsx?raw';
import { homepageMetrics } from '../.openElement/beta3-ledger.ts';

export const head = { title: 'OpenElement', lang: 'zh' };

export default function Home() {
  const componentSource = componentExample;
  const routeSource = routeExample;
  const metrics = `Pages: ${homepageMetrics.pages} · Initial JavaScript: ${homepageMetrics.javascriptBytes} B (${homepageMetrics.gzipBytes} B gzip)`;
  return (
    <div>
      <header>
        <a href='/'>OpenElement</a>
        <a href='/'>English</a>
        <doc-search />
      </header>
      <main class='home' data-pagefind-body=''>
        <h1>构建原生 Web 组件应用</h1>
        <p>从静态页面开始，按需加入响应式组件和服务端路由。</p>
        <p>
          <a href='/zh/start/getting-started'>快速开始</a>
        </p>
        <section class='tabs' aria-label='Code examples'>
          <h2>代码示例</h2>
          <input type='radio' name='example' id='tab-component' checked />
          <label for='tab-component'>组件</label>
          <input type='radio' name='example' id='tab-route' />
          <label for='tab-route'>路由</label>
          <pre class='example component'>
            <code>{componentSource}</code>
          </pre>
          <pre class='example route'>
            <code>{routeSource}</code>
          </pre>
        </section>
        <p>{metrics}</p>
      </main>
    </div>
  );
}
