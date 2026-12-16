import { buildSite } from '@openelement/oros/generator';
import oros from '@openelement/oros/agent-docs.json' with { type: 'json' };
import { copyFile, cp, mkdtemp, rm } from 'node:fs/promises';
import { header } from './header.js';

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
    transformText: (text) =>
      text.replaceAll('{{OROS_ARCHIVE}}', `openelement-oros-${oros.version}.tgz`),
    title: 'Oros by openElement',
    origin: 'https://oros.openelement.org',
    cleanCanonicalUrls: true,
    icon: '/mark.svg',
    assets,
    theme: 'theme.css',
    scripts: ['/preference.js'],
    header,
    sectionAnchor: (lang, heading) =>
      lang === 'zh' ? `链接到“${heading}”` : `Link to “${heading}”`,
    alignedSections: true,
    search: true,
  });
} finally {
  await rm(assets, { recursive: true, force: true });
}
