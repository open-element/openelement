// Probe the public runtime exports shared by the supported release lines.
const ELEMENT_RUNTIME_IMPORT =
  "import { computed, escapeAttr, escapeHtml, HYDRATION_STRATEGIES, isValidTagName, renderToString, signal } from '@openelement/element';";

const ELEMENT_RUNTIME_ASSERTIONS = [
  "if (![computed, escapeAttr, escapeHtml, isValidTagName, renderToString, signal].every((value) => typeof value === 'function')) throw new Error('expected Element runtime exports');",
  "if (!Array.isArray(HYDRATION_STRATEGIES) || !HYDRATION_STRATEGIES.includes('load') || !HYDRATION_STRATEGIES.includes('visible')) throw new Error('expected hydration strategies');",
  'const count = signal(0);',
  'const doubled = computed(() => count.value * 2);',
  'count.value = 21;',
  "if (doubled.value !== 42) throw new Error('computed signal update failed');",
  "if (escapeHtml('<b>&</b>') !== '&lt;b&gt;&amp;&lt;/b&gt;') throw new Error('HTML escaping failed');",
  "if (escapeHtml(String.fromCharCode(34, 39)) !== '&quot;&#39;') throw new Error('HTML quote escaping failed');",
  "if (escapeAttr('a&b\"c') !== 'a&amp;b&quot;c') throw new Error('attribute escaping failed');",
  "if (!isValidTagName('my-counter') || isValidTagName('invalid') || isValidTagName('xml-counter')) throw new Error('tag validation failed');",
].join('\n');

export const NODE_ELEMENT_SMOKE_SOURCE = [
  "import { readFileSync } from 'node:fs';",
  ELEMENT_RUNTIME_IMPORT,
  ELEMENT_RUNTIME_ASSERTIONS,
  "const lock = JSON.parse(readFileSync(new URL('./package-lock.json', import.meta.url), 'utf8'));",
  "const forbidden = Object.keys(lock.packages).find((path) => ['@openelement/router', 'vite'].includes(path.split('node_modules/').at(-1)));",
  'if (forbidden) throw new Error(`Element installed an unexpected runtime dependency at ${forbidden}`);',
  "console.log('published Element runtime works without Router or Vite');",
].join('\n');

export const NODE_RUNTIME_SMOKE_SOURCE = [
  ELEMENT_RUNTIME_IMPORT,
  "import { defineIslandConfig, definePage } from '@openelement/router';",
  ELEMENT_RUNTIME_ASSERTIONS,
  "if (![defineIslandConfig, definePage].every((value) => typeof value === 'function')) throw new Error('expected published Router exports');",
  "if (defineIslandConfig({ hydrate: 'only' }).hydrate !== 'only') throw new Error('island config failed');",
  "if (typeof definePage(() => null) !== 'function') throw new Error('function page definition failed');",
  "console.log('published Element and Router runtime imports and behavior passed');",
].join('\n');

export const VITE_SMOKE_SOURCE = [
  "import { openPipeline } from '@openelement/router/vite';",
  "if (typeof openPipeline !== 'function') throw new Error('expected published public function');",
].join('\n');
