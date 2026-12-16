import { checkOutput, emit } from './output.js';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { getConfig } from './content/core.js';
import { toMarkdown } from 'mdast-util-to-markdown';
import { gfmToMarkdown } from 'mdast-util-gfm';
import { pages } from './content/pages.js';

// Read only the labelled list on an opted-in section, never commands in examples.
function describeTask(title, body) {
  const list = body.children[0];
  if (!title.startsWith('Offline task — ')) return {};
  if (list?.type !== 'list') throw Error(title + ': expected a task field list');
  const fields = {};
  for (const item of list.children) {
    const [label, ...nodes] = item.children[0]?.children ?? [];
    const key = /^(Environment|Entry|Command|Dependency|Symbols|Diagnostics): $/
      .exec(label?.value)?.[1]
      ?.toLowerCase();
    const multiple = key === 'symbols' || key === 'diagnostics';
    if (
      !key ||
      key in fields ||
      item.children.length !== 1 ||
      label.type !== 'text' ||
      nodes.length % 2 !== 1 ||
      (!multiple && nodes.length !== 1) ||
      nodes.some((node, i) =>
        i % 2
          ? node.type !== 'text' || node.value.trim() !== ','
          : node.type !== 'inlineCode' || !node.value.trim(),
      )
    )
      throw Error(`${title}: invalid task field ${label?.value}`);
    fields[key] = multiple
      ? nodes.filter((_, i) => i % 2 === 0).map((node) => node.value)
      : nodes[0].value;
  }
  if (
    !fields.environment ||
    !fields.symbols ||
    [fields.entry, fields.command, fields.dependency].filter(Boolean).length !== 1
  )
    throw Error(
      title + ': expected Environment, Symbols and exactly one of Entry, Command or Dependency',
    );
  return fields;
}

const indexFile = 'agent-docs.json';

// A previous index is data, never permission to remove arbitrary files.
async function existing(output, file) {
  try {
    return JSON.parse(await readFile(join(output, file), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

async function staleFiles(output, name, files) {
  await checkOutput(output, [indexFile, ...files.keys()]);
  const previous = await existing(output, indexFile);
  if (
    previous !== undefined &&
    (previous?.schema !== 1 || previous.name !== name || !Array.isArray(previous.tasks))
  )
    throw Error('Oros: conflicting ' + indexFile);
  const owned = Map.groupBy(previous?.tasks ?? [], (task) => task.file);
  const stale = [];
  for (const file of new Set([...owned.keys(), ...files.keys()])) {
    if (
      typeof file !== 'string' ||
      !/^agent-docs(?:\/[\p{L}\p{N}_-][\p{L}\p{N}_.-]*)+\.json$/u.test(file)
    )
      throw Error('Oros: invalid manual path ' + file);
    const records = await existing(output, file);
    if (records === undefined) continue;
    const tasks = owned.get(file);
    if (
      !tasks ||
      !Array.isArray(records) ||
      records.length !== tasks.length ||
      records.some(
        (record, i) =>
          record?.title !== tasks[i].title ||
          record?.anchor !== tasks[i].anchor ||
          typeof record?.markdown !== 'string',
      )
    )
      throw Error('Oros: conflicting manual record ' + file);
    if (!files.has(file)) stale.push(join(output, file));
  }
  return stale;
}

export async function writeManual(entries, manifest, output) {
  const { name, version, exports, main, types, bin, engines, customElements } = manifest;
  if (!name || !version) throw Error('Oros: package.json requires name and version');
  const files = new Map();
  const tasks = pages(entries, '.json').flatMap(({ path, title, lang, blocks }) => {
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
    files.set(file, JSON.stringify(records));
    return tasks;
  });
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
    tasks,
  };
  const stale = await staleFiles(output, name, files);
  await Promise.all([...files].map(([file, data]) => emit(output, file, data)));
  for (const path of stale) await rm(path);
  await emit(output, indexFile, JSON.stringify(index));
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
