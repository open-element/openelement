import { compileServerComponentModule } from '@openelement/compiler';
import { buildSite } from '@openelement/oros/generator';
import oros from '@openelement/oros/agent-docs.json' with { type: 'json' };
import { copyFile, cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';

const temp = await mkdtemp('.openElement-');
try {
  const source = await readFile('header.tsx', 'utf8');
  const { code } = compileServerComponentModule(source, 'header.tsx');
  await writeFile(temp + '/header.ts', code);
  const { header } = await import('./' + temp + '/header.ts');

  const assets = temp + '/assets';
  await cp('public', assets, { recursive: true });
  for (const family of ['inter', 'jetbrains-mono']) {
    const font = import.meta.resolve('@fontsource-variable/' + family + '/package.json');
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
  await rm(temp, { recursive: true, force: true });
}
