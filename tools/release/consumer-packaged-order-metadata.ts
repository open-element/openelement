/** Only the harness reads the schema. Neither the author nor the browser imports UI. */
import { strict as assert } from 'node:assert';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  validateCustomElementsManifest,
  type CustomElementsManifest,
} from '../../packages/ui/tools/generate-cem.ts';

// Public fields and events are application decisions. Get the tag, constructor,
// attribute channel and module from the installed compiler's actual output.
const controls = [
  {
    file: 'quantity',
    field: 'quantity',
    type: 'number',
    slot: true,
    part: 'add',
    event: 'quantity-change',
    detail: 'number',
  },
  { file: 'editor', field: 'order', type: '{name:string}', slot: true },
  {
    file: 'form',
    field: 'locale',
    type: 'string',
    part: 'save',
    event: 'order-saved',
    detail: 'Receipt',
  },
];

export async function writeOrderMetadata(dist: string) {
  const modules: CustomElementsManifest['modules'] = [];
  const registration: string[] = [];
  for (const { file, field, type, slot, part, event, detail } of controls) {
    const path = file + '.js';
    const entry = await import(pathToFileURL(join(dist, path)).href);
    const tagName = entry.__oeElementTag;
    const name = Object.keys(entry).find(
      (key) => key !== 'default' && entry[key] === entry.default,
    );
    assert(name && tagName === 'order-' + file && field in entry.default.prototype, file);
    const attributes: string[] = entry.default.observedAttributes;
    const attribute = attributes[0];
    assert.deepEqual(attributes, file === 'editor' ? [] : [field]);
    const member = { kind: 'field' as const, name: field, type: { text: type }, attribute };
    const eventType = 'CustomEvent<' + detail + '>';
    modules.push({
      kind: 'javascript-module',
      path,
      declarations: [
        {
          kind: 'class',
          name,
          tagName,
          customElement: true,
          members: [member],
          ...(attribute
            ? { attributes: [{ name: attribute, fieldName: field, type: member.type }] }
            : {}),
          ...(event ? { events: [{ name: event, type: { text: eventType } }] } : {}),
          ...(slot ? { slots: [{ name: '' }] } : {}),
          ...(part ? { cssParts: [{ name: part }] } : {}),
          ...(file === 'quantity'
            ? { cssProperties: [{ name: '--order-ink', default: 'black' }] }
            : {}),
        },
      ],
    });
    registration.push(
      `import ${name} from './${path}'\ncustomElements.define('${tagName}',${name})`,
    );
    await writeFile(
      join(dist, file + '.d.ts'),
      `export declare class ${name} extends HTMLElement {${field}:${type}}
export default ${name}
${detail === 'Receipt' ? 'export interface Receipt {version:1; id:string; quantity:number; total:number}' : ''}
declare global {
 interface HTMLElementTagNameMap {'${tagName}':${name}}
 ${event ? "interface HTMLElementEventMap {'" + event + "':" + eventType + '}' : ''}
}`,
    );
  }
  await writeFile(
    join(dist, 'custom-elements.json'),
    JSON.stringify({ schemaVersion: '2.1.0', modules }, null, 2),
  );
  await writeFile(join(dist, 'register.js'), registration.join('\n'));
  await writeFile(
    join(dist, 'register.d.ts'),
    controls.map(({ file }) => "import './" + file + ".js'").join('\n'),
  );
}

export async function checkOrderMetadata(directory: string) {
  const pkg = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
  const cem: CustomElementsManifest = JSON.parse(
    await readFile(join(directory, pkg.customElements), 'utf8'),
  );
  validateCustomElementsManifest(cem);
  assert.equal(cem.modules.length, controls.length);
  for (const { path, declarations } of cem.modules) {
    const entry = await import(pathToFileURL(join(directory, path)).href);
    for (const { name, tagName, members, attributes } of declarations) {
      assert.equal(entry[name], entry.default);
      assert.equal(tagName, entry.__oeElementTag);
      assert.equal(pkg.exports['./' + tagName.slice('order-'.length)].default, './' + path);
      assert.deepEqual(
        entry.default.observedAttributes,
        (attributes ?? []).map((attr) => attr.name),
      );
      for (const field of members) assert(field.name in entry.default.prototype, field.name);
    }
  }
  console.log('PASS order-controls CEM', pkg.version);
}
