import componentExample from '../examples/counter.tsx?raw';
import routeExample from '../examples/route.tsx?raw';
import { homepageMetrics } from '../.openElement/beta3-ledger.ts';

export const head = { title: 'OpenElement', lang: 'en' };

export default function Home() {
  const componentSource = componentExample;
  const routeSource = routeExample;
  const metrics = `Pages: ${homepageMetrics.pages} · Initial JavaScript: ${homepageMetrics.javascriptBytes} B (${homepageMetrics.gzipBytes} B gzip)`;
  return (
    <div>
      <header>
        <a href='/'>OpenElement</a>
        <a href='/zh'>中文</a>
        <doc-search />
      </header>
      <main class='home' data-pagefind-body=''>
        <h1>Build applications with native Web Components</h1>
        <p>Start with static pages and add reactive components and server routes where needed.</p>
        <p>
          <a href='/start/getting-started'>Get started</a>
        </p>
        <section class='tabs' aria-label='Code examples'>
          <h2>Code examples</h2>
          <input type='radio' name='example' id='tab-component' checked />
          <label for='tab-component'>Component</label>
          <input type='radio' name='example' id='tab-route' />
          <label for='tab-route'>Route</label>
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
