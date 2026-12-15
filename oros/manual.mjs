import { readFile } from 'node:fs/promises';
import getConfig from '@doc-kit/core/utils/configuration/index.mjs';
import { toMarkdown } from 'mdast-util-to-markdown';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { pages, emit } from './pages.mjs';

export async function writeManual(entries, { name, version, exports }, output) {
  if (!name || !version) throw Error('Oros: package.json requires name and version');
  const imports =
    typeof exports === 'object' &&
    exports &&
    Object.keys(exports).some((key) => key.startsWith('.'))
      ? Object.keys(exports).filter((key) => exports[key] && key !== './agent-docs.json')
      : ['.'];
  const tasks = await Promise.all(
    pages(entries, '.json').map(async ({ path, title, lang, blocks }) => {
      const file = 'agent-docs' + path + '.json';
      const records = blocks.map(({ text, slug, body }) => ({
        title: text || title,
        anchor: slug,
        markdown: toMarkdown(body, { extensions: [gfmToMarkdown()] }),
      }));
      await emit(output, file, JSON.stringify(records));
      return { title, lang, file };
    }),
  );
  const index = { schema: 1, name, version, imports, tasks };
  await emit(output, 'agent-docs.json', JSON.stringify(index));
  return index;
}

export default {
  name: 'oros-manual',
  dependsOn: '@doc-kit/core/metadata',
  async generate(entries) {
    const { output } = getConfig('oros-manual');
    return writeManual(entries, JSON.parse(await readFile('package.json', 'utf8')), output);
  },
};
