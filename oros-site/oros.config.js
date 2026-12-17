import { compileServerComponentModule } from '@openelement/compiler';
import oros from '@openelement/oros/package.json' with { type: 'json' };
import { runnerImport } from 'vite';

const {
  module: { header },
} = await runnerImport('./header.tsx', {
  configFile: false,
  plugins: [
    {
      name: 'site-header',
      enforce: 'pre',
      transform(source, id) {
        if (id.endsWith('/header.tsx')) return compileServerComponentModule(source, id).code;
      },
    },
  ],
});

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
  cleanCanonicalUrls: true,
  icon: '/mark.svg',
  assets: 'public',
  assetFiles,
  theme: 'theme.css',
  scripts: ['/preference.js'],
  header,
  sectionAnchor: (lang, heading) => (lang === 'zh' ? `链接到“${heading}”` : `Link to “${heading}”`),
  alignedSections: true,
  search: true,
};
