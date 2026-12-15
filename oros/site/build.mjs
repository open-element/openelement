import { buildSite } from '@openelement/oros/generator';
import { highlightClasses } from '@openelement/oros/highlight';
import { createHighlighter, createCssVariablesTheme } from 'shiki';
import { appendFile, readFile, copyFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { header } from './header.mjs';

const theme = createCssVariablesTheme({ variablePrefix: '--shiki-' });
const highlighter = await createHighlighter({
  themes: [theme],
  langs: ['js', 'sh', 'json', 'md', 'yaml'],
});
const assets = await mkdtemp('site-assets-');
try {
  await cp('public', assets, { recursive: true });
  await appendFile(
    assets + '/theme.css',
    await readFile(new URL(import.meta.resolve('@openelement/oros/highlight.css'))),
  );
  for (const family of ['inter', 'jetbrains-mono']) {
    const font = new URL('./node_modules/@fontsource-variable/' + family + '/', import.meta.url);
    await copyFile(
      new URL('files/' + family + '-latin-wght-normal.woff2', font),
      assets + '/' + family + '.woff2',
    );
    await copyFile(new URL('LICENSE', font), assets + '/' + family + '.txt');
  }
  await buildSite({
    title: 'Oros by openElement',
    origin: 'https://oros.openelement.org',
    assets,
    stylesheet: '/theme.css',
    header: (page) => '<script src="/preference.js"></script>' + header(page),
    sectionAnchor: (lang, heading) =>
      lang === 'zh' ? `链接到“${heading}”` : `Link to “${heading}”`,
    search: true,
    highlight(code, lang, fallback) {
      return lang
        ? highlighter.codeToHtml(code, { lang, theme, transformers: [highlightClasses] })
        : fallback;
    },
  });
} finally {
  highlighter.dispose();
  await rm(assets, { recursive: true, force: true });
}
