import { readFile } from 'node:fs/promises';
import getConfig from '@doc-kit/core/utils/configuration/index.mjs';
import { toMarkdown } from 'mdast-util-to-markdown';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { pages, emit } from './pages.mjs';

// Read only the labelled list on an opted-in section, never commands in examples.
function describeTask(title, body) {
  const list = body.children[0];
  if (!title.startsWith('Offline task — ') || list?.type !== 'list') return {};
  const fields = {};
  for (const item of list.children) {
    const [label, ...nodes] = item.children[0]?.children ?? [];
    const key = /^(Environment|Entry|Command|Dependency|Symbols|Diagnostics): $/
      .exec(label?.value)?.[1]
      ?.toLowerCase();
    const values = nodes.filter((node) => node.type === 'inlineCode').map((node) => node.value);
    const multiple = key === 'symbols' || key === 'diagnostics';
    if (!key || key in fields || !values.length || (!multiple && values.length !== 1))
      throw Error(`${title}: invalid task field ${label?.value}`);
    fields[key] = multiple ? values : values[0];
  }
  return fields;
}

export async function writeManual(entries, manifest, output) {
  const { name, version, exports, main, types, bin, engines, customElements } = manifest;
  if (!name || !version) throw Error('Oros: package.json requires name and version');
  const sections = await Promise.all(
    pages(entries, '.json').map(async ({ path, title, lang, blocks }) => {
      const file = 'agent-docs' + path + '.json';
      const tasks = blocks.map(({ text, slug, body }) => ({
        title: text || title,
        anchor: slug,
        lang,
        file,
        ...describeTask(text, body),
      }));
      const records = tasks.map(({ title, anchor }, i) => ({
        title,
        anchor,
        markdown: toMarkdown(blocks[i].body, { extensions: [gfmToMarkdown()] }),
      }));
      await emit(output, file, JSON.stringify(records));
      return tasks;
    }),
  );
  const index = {
    schema: 1,
    name,
    version,
    exports,
    main,
    types,
    bin,
    engines,
    customElements,
    tasks: sections.flat(),
  };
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
