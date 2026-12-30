import oros from '@openelement/oros/package.json' with { type: 'json' };
import { decorateHtml } from './decorate.js';
import { header } from './header.js';

const assetFiles = {};
for (const family of ['inter', 'jetbrains-mono']) {
  const pkg = import.meta.resolve('@fontsource-variable/' + family + '/package.json');
  assetFiles[family + '.woff2'] = new URL('files/' + family + '-latin-wght-normal.woff2', pkg);
  assetFiles[family + '.txt'] = new URL('LICENSE', pkg);
}

export default {
  transformText: (text) =>
    text.replaceAll('{{OROS_ARCHIVE}}', `openelement-oros-${oros.version}.tgz`),
  title: 'Oros by openElement',
  origin: 'https://oros.openelement.org',
  image: '/og-default.png',
  colorScheme: 'light dark',
  cleanCanonicalUrls: true,
  icon: '/mark.svg',
  assets: 'public',
  assetFiles,
  theme: 'theme.css',
  headScripts: ['/preference.js'],
  scripts: [{ src: '/site-ui.js', defer: true }],
  fontPreloads: ['/inter.woff2', '/jetbrains-mono.woff2'],
  decorateHtml,
  header,
  headingId: (label) => (label === 'MDX 与 Markdoc' ? 'mdx-and-markdoc' : undefined),
  sectionAnchor: (lang, heading) => (lang === 'zh' ? `链接到“${heading}”` : `Link to “${heading}”`),
  alignedSections: true,
  search: 'lazy',
};
