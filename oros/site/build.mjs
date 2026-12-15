import { buildSite } from '@openelement/oros/generator';
import { copyFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { header } from './header.mjs';

const assets = await mkdtemp('site-assets-');
try {
  await cp('public', assets, { recursive: true });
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
  });
} finally {
  await rm(assets, { recursive: true, force: true });
}
