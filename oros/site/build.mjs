import { buildSite } from '@openelement/oros/generator';
import { createHighlighter } from 'shiki';
import { copyFile } from 'node:fs/promises';
import { header } from './header.mjs';

const theme = 'github-dark';
const highlighter = await createHighlighter({
  themes: [theme],
  langs: ['js', 'sh', 'json', 'md', 'yaml'],
});
try {
  await buildSite({
    title: 'Oros by openElement',
    origin: 'https://oros.openelement.org',
    assets: 'public',
    stylesheet: '/theme.css',
    header,
    sectionAnchor: (lang) => (lang === 'zh' ? '本节链接' : 'Link to section'),
    search: true,
    highlight(code, lang, fallback) {
      return lang ? highlighter.codeToHtml(code, { lang, theme }) : fallback;
    },
  });
} finally {
  highlighter.dispose();
}
const font = new URL('./node_modules/@fontsource/instrument-serif/', import.meta.url);
await copyFile(
  new URL('files/instrument-serif-latin-400-normal.woff2', font),
  'dist/instrument-serif.woff2',
);
await copyFile(new URL('LICENSE', font), 'dist/instrument-serif.txt');
