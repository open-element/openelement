// Both archives include this module. Neither CLI needs the other installed.

// A site-owned starter theme. Oros 0.2.2 ships no default stylesheet, so the
// scaffold provides the light/dark reading layout, code samples and copy
// control styling it links through `theme: './theme.css'`.
const starterTheme = `@import "@openelement/oros/highlight.css";

:root {
  color-scheme: light dark;
  --oro-bg: #ffffff;
  --oro-fg: #1b1f24;
  --oro-muted: #5c6570;
  --oro-line: #e3e7ec;
  --oro-panel: #f6f8fa;
  --oro-accent: #2f5bea;
  --oro-code-bg: #f6f8fa;
  --oro-code-fg: #24292f;
  --surface-code: var(--oro-code-bg);
  --surface-code-foreground: var(--oro-code-fg);
  --oro-radius: 10px;
  --oro-font-sans: Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  --oro-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

@media (prefers-color-scheme: dark) {
  :root {
    --oro-bg: #0f1115;
    --oro-fg: #e8ebf0;
    --oro-muted: #9aa3b2;
    --oro-line: #262b33;
    --oro-panel: #161a20;
    --oro-accent: #8ab4ff;
    --oro-code-bg: #12151a;
    --oro-code-fg: #d6dae1;
  }
}

* { box-sizing: border-box; }

body {
  margin: 0;
  background: var(--oro-bg);
  color: var(--oro-fg);
  font-family: var(--oro-font-sans);
  font-size: 16px;
  line-height: 1.7;
  -webkit-font-smoothing: antialiased;
}

.skip {
  position: absolute;
  left: -9999px;
  top: 0;
  z-index: 100;
  padding: 0.6rem 0.9rem;
  border-radius: 0 0 6px 0;
  background: var(--oro-fg);
  color: var(--oro-bg);
}
.skip:focus { left: 0; }

header[data-header] {
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 1rem;
  padding: 0.7rem clamp(1rem, 3vw, 2rem);
  border-bottom: 1px solid var(--oro-line);
  background: color-mix(in srgb, var(--oro-bg) 88%, transparent);
  backdrop-filter: blur(10px);
}

.oros-brand {
  margin-inline-end: auto;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.oros-nav { display: flex; gap: 1rem; }
.oros-nav a,
header[data-header] > a {
  color: var(--oro-muted);
  font-size: 0.9rem;
  text-decoration: none;
}
.oros-nav a:hover,
header[data-header] > a:hover { color: var(--oro-fg); }

.oros-languages { position: relative; font-size: 0.9rem; }
.oros-languages summary {
  cursor: pointer;
  list-style: none;
  color: var(--oro-muted);
}
.oros-languages summary::-webkit-details-marker { display: none; }
.oros-languages > div {
  position: absolute;
  inset-inline-end: 0;
  top: calc(100% + 0.4rem);
  min-width: 8rem;
  padding: 0.35rem;
  border: 1px solid var(--oro-line);
  border-radius: var(--oro-radius);
  background: var(--oro-bg);
  box-shadow: 0 10px 30px rgb(0 0 0 / 12%);
}
.oros-languages a {
  display: block;
  padding: 0.35rem 0.6rem;
  border-radius: 6px;
  color: var(--oro-fg);
  text-decoration: none;
}
.oros-languages a:hover { background: var(--oro-panel); }

.oros-layout {
  display: grid;
  grid-template-columns: minmax(11rem, 14rem) minmax(0, 1fr) minmax(10rem, 13rem);
  gap: clamp(1.25rem, 3vw, 2.5rem);
  max-width: 78rem;
  margin: 0 auto;
  padding: 2rem clamp(1rem, 3vw, 2rem) 3.5rem;
  align-items: start;
}
.oros-layout:not(:has(> .oros-outline)) {
  grid-template-columns: minmax(11rem, 14rem) minmax(0, 1fr);
}
.oros-layout:has(> .oros-home) {
  grid-template-columns: minmax(0, 48rem);
  justify-content: center;
}

.oros-pages,
.oros-outline {
  position: sticky;
  top: 4.5rem;
  grid-column: 1;
  grid-row: 1;
  font-size: 0.9rem;
}
.oros-outline { grid-column: 3; }
.oros-pages > summary,
.oros-outline > summary {
  margin-bottom: 0.55rem;
  cursor: pointer;
  list-style: none;
  color: var(--oro-muted);
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}
.oros-pages > summary::-webkit-details-marker,
.oros-outline > summary::-webkit-details-marker { display: none; }
.oros-pages nav,
.oros-outline nav { display: grid; gap: 0.1rem; }
.oros-pages a,
.oros-outline a {
  display: block;
  padding: 0.38rem 0.6rem;
  border-radius: 7px;
  color: var(--oro-muted);
  line-height: 1.4;
  text-decoration: none;
}
.oros-pages a:hover,
.oros-outline a:hover { background: var(--oro-panel); color: var(--oro-fg); }
.oros-pages a[aria-current="page"] {
  background: var(--oro-panel);
  color: var(--oro-fg);
  font-weight: 600;
}
.oros-outline a[data-depth="3"] { padding-inline-start: 1.25rem; }

#oros-content,
.oros-layout > main { min-width: 0; }
#oros-content { grid-column: 2; grid-row: 1; }
.oros-layout:has(> .oros-home) > main { grid-column: 1; }

#oros-content h1 {
  margin: 0 0 1rem;
  font-size: clamp(2rem, 4vw, 2.6rem);
  line-height: 1.15;
  letter-spacing: -0.03em;
}
#oros-content h2 {
  margin: 2.2rem 0 0.75rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--oro-line);
  font-size: 1.45rem;
  letter-spacing: -0.015em;
}
#oros-content h3 { margin: 1.6rem 0 0.5rem; font-size: 1.1rem; }
#oros-content h2,
#oros-content h3 { scroll-margin-top: 5rem; }
#oros-content p,
#oros-content ul,
#oros-content ol { margin: 0.85rem 0; }
#oros-content ul,
#oros-content ol { padding-inline-start: 1.35rem; }
#oros-content a { color: var(--oro-accent); text-underline-offset: 3px; }
#oros-content :not(pre) > code {
  padding: 0.12em 0.35em;
  border: 1px solid var(--oro-line);
  border-radius: 5px;
  background: var(--oro-panel);
  font-family: var(--oro-font-mono);
  font-size: 0.87em;
}
#oros-content blockquote {
  margin: 1.2rem 0;
  padding: 0.2rem 0 0.2rem 1rem;
  border-inline-start: 3px solid var(--oro-line);
  color: var(--oro-muted);
}
#oros-content table {
  width: 100%;
  margin: 1.2rem 0;
  border-collapse: collapse;
  font-size: 0.92rem;
}
#oros-content th,
#oros-content td {
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--oro-line);
  text-align: start;
  vertical-align: top;
}
#oros-content th { background: var(--oro-panel); }

.sample {
  margin: 1.3rem 0;
  overflow: hidden;
  border: 1px solid var(--oro-line);
  border-radius: var(--oro-radius);
  background: var(--oro-code-bg);
  color: var(--oro-code-fg);
}
.sample figcaption {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-height: 2.5rem;
  padding: 0 0.35rem 0 0.9rem;
  border-bottom: 1px solid var(--oro-line);
  color: var(--oro-muted);
  font-size: 0.78rem;
  font-weight: 600;
}
.sample figcaption::before {
  content: "</>";
  margin-inline-end: 0.35rem;
  color: var(--oro-fg);
  font-family: var(--oro-font-mono);
}
.sample.terminal figcaption::before { content: ">_"; }
.sample pre {
  margin: 0;
  overflow-x: auto;
  padding: 1rem 1.1rem;
  background: transparent;
  font-size: 0.85rem;
  line-height: 1.65;
}
.sample code { font-family: var(--oro-font-mono); }

oros-code-copy {
  display: inline-flex;
  margin-inline-start: auto;
}
.oros-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  min-height: 2rem;
  min-width: 2rem;
  padding: 0 0.4rem;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--oro-muted);
  font: inherit;
  font-size: 0.75rem;
  cursor: pointer;
}
.oros-copy:hover {
  background: color-mix(in srgb, var(--oro-fg) 8%, transparent);
  color: var(--oro-fg);
}
.oros-copy::after { content: "⧉"; font-size: 1rem; line-height: 1; }

.oros-neighbors {
  grid-column: 2;
  grid-row: 2;
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  margin-top: 2.5rem;
  padding-top: 1.2rem;
  border-top: 1px solid var(--oro-line);
  font-size: 0.9rem;
}
.oros-layout:has(> .oros-home) > .oros-neighbors { grid-column: 1; }
.oros-neighbors a { color: var(--oro-accent); text-decoration: none; }
.oros-neighbors a[rel="next"] { margin-inline-start: auto; text-align: end; }

@media (max-width: 62rem) {
  .oros-layout,
  .oros-layout:not(:has(> .oros-outline)),
  .oros-layout:has(> .oros-home) {
    grid-template-columns: minmax(0, 1fr);
  }
  .oros-pages,
  .oros-outline,
  #oros-content,
  .oros-layout > main,
  .oros-neighbors,
  .oros-layout:has(> .oros-home) > .oros-neighbors {
    grid-column: 1;
    grid-row: auto;
  }
  .oros-pages,
  .oros-outline {
    position: static;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--oro-line);
    border-radius: var(--oro-radius);
    background: var(--oro-panel);
  }
  .oros-pages > summary,
  .oros-outline > summary { margin-bottom: 0.25rem; }
  .oros-neighbors { margin-top: 2rem; }
}
`;

export function starter(name = 'Counter') {
  const files = {
    'oros.config.mjs': `export default { title: '${name}', base: '/', search: true, colorScheme: 'light dark', theme: './theme.css' };\n`,
    'theme.css': starterTheme,
  };
  for (const lang of ['en', 'zh']) {
    const zh = lang === 'zh';
    const dir = zh ? 'docs/zh' : 'docs';
    const page = (key, order, body) => {
      files[`${dir}/${key}.md`] =
        `---\nlang: ${lang}\ntranslationKey: ${key}\norder: ${order}\n---\n\n${body}\n`;
    };
    page(
      'index',
      1,
      zh
        ? `# 欢迎使用 ${name}\n\n编辑 \`docs/zh/index.md\` 后保存。试试 [API](./api.md)，或[预览站点](./guide.md)。`
        : `# Welcome to ${name}\n\nEdit \`docs/index.md\` and save. Try the [API](./api.md) or [preview the site](./guide.md).`,
    );
    page(
      'guide',
      2,
      zh
        ? '# 预览站点\n\n运行 `npx oros build` 和 `npx oros preview`，打开终端中的网址。\n\n## 离线手册\n\n运行 `npx oros manual` 生成 `dist/agent-docs.json`。[返回首页](./index.md)'
        : '# Preview the site\n\nRun `npx oros build` and `npx oros preview`. Open the printed URL.\n\n## Offline manual\n\nRun `npx oros manual` to create `dist/agent-docs.json`. [Back home](./index.md)',
    );
    page(
      'api',
      3,
      '# API\n\n## count\n\n' +
        (zh ? '给一个数字加一。' : 'Add one to a number.') +
        '\n\n```js\nexport const count = value => value + 1;\n```',
    );
  }
  return files;
}
