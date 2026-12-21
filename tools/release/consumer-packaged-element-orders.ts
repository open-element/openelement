/** Build once with the installed compiler, then consume the archive from a sibling project. */
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { checkOrderMetadata, writeOrderMetadata } from './consumer-packaged-order-metadata.ts';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import { CONSUMER_NPM_FLAGS, runConsumerOrThrow } from './consumer-packaged-process.ts';

const sources = {
  quantity: `import {send} from './dispatch.js';
import {useHost} from '@openelement/element/lifecycle';
export const openElement={root:'shadow',properties:{quantity:{default:1}}};
export default function Quantity(props:{quantity:number}){
  const host=useHost() as HTMLElement & {quantity:number};
  return <section><slot/><button part="add" type="button" onClick={(e:Event)=>{
    host.quantity++;
    send(e.currentTarget,host.quantity)
  }}>Add</button><output>{props.quantity}</output></section>
}`,
  editor: `export const openElement={root:'shadow',properties:{order:{attribute:false,default:{}}}};
export default function Editor(props:{order:{name:string}}){
  return <article><h2>{props.order?.name ?? 'Order'}</h2><slot/></article>
}`,
};

// Only the host is compiled separately. Native TSX writes attributes on dash tags,
// so pass the object through the child's DOM property, never a string attribute.
const nativeHost = `export const openElement={root:'light',properties:{quantity:{default:1}}};
export default function Checkout(props:{quantity:number}){
  return <order-editor><order-quantity quantity={props.quantity}>Item</order-quantity></order-editor>
}`;

const hosts = {
  native: `import Checkout from './checkout.js'
customElements.define('order-checkout',Checkout)
function clear(){host.replaceChildren()}
function draw(n,order){
  if(!host.firstChild)host.append(document.createElement('order-checkout'))
  host.firstChild.quantity=n
  host.querySelector('order-editor').order=order
}`,
  plain: `function clear(){host.replaceChildren()}
function draw(n,order){
  if(!host.firstChild)host.innerHTML='<order-editor><order-quantity quantity="1">Item</order-quantity></order-editor>'
  host.firstChild.order=order
  host.firstChild.firstChild.quantity=n
}`,
  lit: `import {html,render} from 'lit'
function clear(){render(null,host)}
function draw(n,order){
  render(html\`<order-editor .order=\${order}><order-quantity .quantity=\${n}>Item</order-quantity></order-editor>\`,host)
}`,
  react: `import {createElement as el} from 'react'
import {createRoot} from 'react-dom/client'
let root=createRoot(host)
function clear(){root.unmount();root=createRoot(host)}
function draw(n,order){
  root.render(el('order-editor',{order},el('order-quantity',{quantity:n},'Item')))
}`,
  vue: `import {h,render} from 'vue'
function clear(){render(null,host)}
function draw(n,order){
  render(h('order-editor',{order},[h('order-quantity',{quantity:n},'Item')]),host)
}`,
};

export async function buildOrderHosts(
  author: string,
  consumer: string,
  element: string,
  protocol: string,
) {
  const dist = join(author, 'orders');
  await mkdir(dist);
  const { version } = JSON.parse(
    await readFile(join(author, 'node_modules/@openelement/element/package.json'), 'utf8'),
  );
  const manifest = {
    name: 'order-controls',
    version: '1.0.0',
    type: 'module',
    sideEffects: ['*.css', './register.js'],
    customElements: 'custom-elements.json',
    exports: {
      './quantity': { types: './quantity.d.ts', default: './quantity.js' },
      './editor': { types: './editor.d.ts', default: './editor.js' },
      './register': { types: './register.d.ts', default: './register.js' },
      './form': { types: './form.d.ts', default: './form.js' },
      './theme.css': './theme.css',
    },
    dependencies: { '@openelement/element': version },
  };
  await copyFile(new URL('./order-form.tsx', import.meta.url), join(author, 'form.tsx'));
  await writeFile(
    join(dist, 'theme.css'),
    `order-quantity::part(add){
    color:var(--order-ink,black);
    background-image:url('./add.svg');
  }`,
  );
  await writeFile(
    join(dist, 'add.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path stroke="currentColor" d="M6 0v12M0 6h12"/></svg>',
  );
  await writeFile(join(dist, 'package.json'), JSON.stringify(manifest));
  await writeFile(
    join(dist, 'dispatch.js'),
    `export function send(target,quantity){
  target.dispatchEvent(new CustomEvent('quantity-change',{detail:quantity,bubbles:true,composed:true}))
 }`,
  );
  await writeFile(
    join(author, 'orders.js'),
    `
 import {compileGeneratedElementIfAdmitted} from '@openelement/compiler'
 import {readFileSync,writeFileSync} from 'node:fs'
 import {createRequire} from 'node:module'
 import assert from 'node:assert/strict'
 assert.throws(()=>createRequire(import.meta.url).resolve('@openelement/router'),{code:'MODULE_NOT_FOUND'})
 const sources={...${JSON.stringify(sources)},form:readFileSync('form.tsx','utf8')}
 if(process.argv[2]==='next') sources.quantity=sources.quantity.replace('>Add<','>Add one<')
 for(const [name,source] of Object.entries(sources)){
   const out=compileGeneratedElementIfAdmitted(source,'orders/'+name+'.tsx',{site:{tag:'order-'+name,root:'shadow'},clientBundle:true})
   writeFileSync('orders/'+name+'.js',out.code)
 }
 const checkout=compileGeneratedElementIfAdmitted(${JSON.stringify(nativeHost)},'checkout.tsx',{site:{tag:'order-checkout',root:'light'},clientBundle:true})
 writeFileSync('checkout.js',checkout.code)`,
  );
  await runConsumerOrThrow('node', ['orders.js'], author);
  await writeOrderMetadata(dist);
  await runConsumerOrThrow('npm', ['pack', './orders', '--ignore-scripts'], author);
  const archive = join(author, 'order-controls-1.0.0.tgz');
  await runConsumerOrThrow('node', ['orders.js', 'next'], author);
  await writeFile(join(dist, 'package.json'), JSON.stringify({ ...manifest, version: '1.1.0' }));
  await runConsumerOrThrow('npm', ['pack', './orders', '--ignore-scripts'], author);
  const next = join(author, 'order-controls-1.1.0.tgz');
  console.log(
    'Order controls 1.1.0',
    createHash('sha256')
      .update(await readFile(next))
      .digest('hex'),
  );
  const dependencies = {
    'order-controls-next': 'file:' + next,
    'order-controls': 'file:' + archive,
    '@openelement/element': 'file:' + element,
    '@openelement/protocol': 'file:' + protocol,
    react: '19.3.1',
    'react-dom': '19.3.1',
    lit: '3.3.3',
    vue: '3.5.48',
    vite: ROOT_DEV_PINS.vite,
    typescript: ROOT_DEV_PINS.typescript,
  };
  console.log(
    'Order controls',
    manifest,
    dependencies,
    createHash('sha256')
      .update(await readFile(archive))
      .digest('hex'),
  );
  await writeFile(
    join(consumer, 'package.json'),
    JSON.stringify({ private: true, type: 'module', dependencies }),
  );
  await runConsumerOrThrow('npm', ['install', ...CONSUMER_NPM_FLAGS], consumer);
  for (const name of ['order-controls', 'order-controls-next'])
    await checkOrderMetadata(join(consumer, 'node_modules', name));
  await copyFile(join(author, 'form.tsx'), join(consumer, 'form.tsx'));
  await writeFile(
    join(consumer, 'check.ts'),
    `import Quantity from 'order-controls/quantity'
import Editor from 'order-controls/editor'
import type {Receipt,OrderFormElement} from 'order-controls/form'
import 'order-controls/register'
// @ts-expect-error A missing constructor must not turn into an untyped import.
import {MissingElement} from 'order-controls/quantity'
const form:OrderFormElement=document.createElement('order-form')
// @ts-expect-error Misspelled properties must fail at the call site.
form.loacle='zh'
form.locale='zh'
form.addEventListener('order-saved',e=>{const receipt:Receipt=e.detail
// @ts-expect-error Prices are numeric.
const price:string=receipt.total})
const editor:Editor=document.createElement('order-editor')
editor.order={name:'Order'}
const quantity:Quantity=document.createElement('order-quantity')
quantity.addEventListener('quantity-change',e=>quantity.quantity=e.detail)
// @ts-expect-error Object properties must not be serialized.
editor.order='{}'
// @ts-expect-error The quantity property takes a number.
quantity.quantity='3'`,
  );
  await runConsumerOrThrow(
    'node',
    [
      'node_modules/typescript/bin/tsc',
      '--noEmit',
      '--strict',
      '--module',
      'nodenext',
      '--target',
      'es2022',
      '--jsx',
      'react-jsx',
      '--jsxImportSource',
      '@openelement/element',
      'form.tsx',
      'check.ts',
    ],
    consumer,
  );
  await copyFile(join(author, 'checkout.js'), join(consumer, 'checkout.js'));
  for (const [name, draw] of Object.entries(hosts)) {
    await writeFile(
      join(consumer, name + '.html'),
      `<!doctype html><style>main{--order-ink:rgb(15, 80, 130)}button{display:none}</style><main></main><script type="module" src="/${name}.js"></script>`,
    );
    await writeFile(
      join(consumer, name + '.js'),
      `import 'order-controls/theme.css'
 import Quantity from 'order-controls/quantity'
 import Editor from 'order-controls/editor'
 function register(){
   customElements.define('order-quantity',Quantity)
   customElements.define('order-editor',Editor)
 }
 const host=document.querySelector('main')
 window.calls=[]
 host.addEventListener('quantity-change',e=>calls.push([e.detail,e.target.localName]))
 ${draw}
 window.clearHost=clear
 window.update=n=>draw(n,window.ref={name:'Order '+n})
 ${name === 'plain' ? 'update(2);register()' : 'register();update(2)'}`,
    );
  }
  await writeFile(
    join(consumer, 'scopes.html'),
    `<!doctype html>
  <shop-cart>Cart quantity: 2</shop-cart><shop-quote>Quote quantity: 5</shop-quote>
  <script>
    if (location.search === '?occupied') {
      window.existingQuantity = class extends HTMLElement {}
      customElements.define('order-quantity', window.existingQuantity)
    }
  </script>
  <script type="module" src="/scopes.js"></script>`,
  );
  await writeFile(
    join(consumer, 'scopes.js'),
    `import Cart from 'order-controls/quantity'
import Quote from 'order-controls-next/quantity'
window.controls=[Cart,Quote]`,
  );
  for (const [entry, pkg] of [
    ['embed.js', 'order-controls'],
    ['upgrade.js', 'order-controls-next'],
  ] as const) {
    await writeFile(
      join(consumer, entry),
      `import '${pkg}/theme.css'
import '${pkg}/register'`,
    );
  }
  await writeFile(
    join(consumer, 'build.js'),
    `
 import {build} from 'vite'
 import {writeFileSync} from 'node:fs'
 import {Editor__ssrHost} from 'order-controls/editor'
 import {Quantity__ssrHost} from 'order-controls/quantity'
 writeFileSync('fragment.html',Editor__ssrHost(undefined,Quantity__ssrHost({quantity:2},'Item')))
 import {createRequire} from 'node:module'
 import assert from 'node:assert/strict'
 for(const name of ['compiler','router']){
   assert.throws(()=>createRequire(import.meta.url).resolve('@openelement/'+name),{code:'MODULE_NOT_FOUND'})
 }
 await build({base:'./',build:{manifest:true,assetsInlineLimit:0,rollupOptions:{input:${JSON.stringify([...Object.keys(hosts).map((name) => name + '.html'), 'embed.js', 'upgrade.js', 'scopes.html'])}}},
 plugins:[{name:'order-graph',generateBundle(){
 const ids=[...this.getModuleIds()]
 assert(ids.some(id=>id.includes('/@openelement/element/')))
 for(const id of ids)assert.doesNotMatch(id,/@openelement\\/(router|compiler)\\/|\\.tsx$/)
 }}]})`,
  );
  await runConsumerOrThrow('node', ['build.js'], consumer);
  const routes: Record<string, string> = { '/scopes.html': 'dist/scopes.html' };
  for (const name of Object.keys(hosts)) routes['/' + name + '.html'] = 'dist/' + name + '.html';
  for (const asset of await readdir(join(consumer, 'dist/assets')))
    routes['/assets/' + asset] = 'dist/assets/' + asset;
  const bundle = JSON.parse(await readFile(join(consumer, 'dist/.vite/manifest.json'), 'utf8'));
  function assets(name: string) {
    const entry = bundle[name];
    const css = new Set<string>();
    const visited = new Set<string>();
    function styles(chunk: { file: string; css?: string[]; imports?: string[] }) {
      if (visited.has(chunk.file)) return;
      visited.add(chunk.file);
      for (const file of chunk.css ?? []) css.add(file);
      for (const id of chunk.imports ?? []) styles(bundle[id]);
    }
    styles(entry);
    assert.equal(css.size, 1);
    return { script: entry.file as string, stylesheet: [...css][0]! };
  }
  return {
    routes,
    original: assets('embed.js'),
    upgrade: assets('upgrade.js'),
    fragment: await readFile(join(consumer, 'fragment.html'), 'utf8'),
  };
}

type OrderWindow = Window & {
  ref: object;
  clearHost(): void;
  update(n: number): void;
  calls: unknown[];
};
export async function proveOrderHosts(page: Page, origin: string) {
  for (const mode of Object.keys(hosts)) {
    const response = await page.goto(origin + '/' + mode + '.html');
    assert.equal(response?.status(), 200);
    for (const n of [2, 5]) {
      if (n === 5) await page.evaluate(() => (window as unknown as OrderWindow).update(5));
      await page.waitForFunction((value) => {
        const editor = document.querySelector('order-editor') as HTMLElement & { order: object };
        const quantity = document.querySelector('order-quantity') as HTMLElement & {
          quantity: number;
        };
        return (
          editor?.order === (window as unknown as OrderWindow).ref &&
          editor?.shadowRoot?.querySelector('h2')?.textContent === 'Order ' + value &&
          quantity.quantity === value &&
          quantity.shadowRoot?.querySelector('output')?.textContent === String(value) &&
          quantity.shadowRoot.querySelector('slot')?.assignedNodes()[0]?.textContent === 'Item'
        );
      }, n);
    }
    assert.equal(await page.locator('order-editor').getAttribute('order'), null);
    const icon = await page.locator('button').evaluate((button) => {
      const style = getComputedStyle(button);
      return [style.color, style.backgroundImage];
    });
    assert.equal(icon[0], 'rgb(15, 80, 130)', mode);
    const asset = /^url\("([^"]+)"\)$/.exec(icon[1]!)?.[1];
    assert(asset?.startsWith(origin + '/assets/'), icon[1]);
    assert.equal((await page.request.get(asset!)).headers()['content-type'], 'image/svg+xml');
    await page.locator('button').click();
    await page.evaluate(() => {
      const editor = document.querySelector('order-editor')!;
      const host = editor.parentElement!;
      for (let i = 0; i < 10; i++) {
        editor.remove();
        host.append(editor);
      }
    });
    await page.locator('button').click();
    assert.deepEqual(
      await page.evaluate(() => (window as unknown as OrderWindow).calls),
      [
        [6, 'order-quantity'],
        [7, 'order-quantity'],
      ],
      mode,
    );
    assert.equal(await page.locator('output').textContent(), '7');
    // Feeding the event value back through the host must not count the increment twice.
    const button = await page.locator('button').elementHandle();
    assert(button);
    for (const value of [7, 1]) {
      await page.evaluate((n) => (window as unknown as OrderWindow).update(n), value);
      await page.getByText('Order ' + value, { exact: true }).waitFor();
      assert.equal(await page.locator('output').textContent(), String(value), mode);
      assert(await button.evaluate((node) => node.isConnected), mode);
    }
    assert.equal(await page.evaluate(() => (window as unknown as OrderWindow).calls.length), 2);
    const prior = await page.locator('order-editor').elementHandle();
    assert(prior);
    await page.evaluate(() => (window as unknown as OrderWindow).clearHost());
    assert.equal(await page.locator('order-editor').count(), 0, mode);
    await page.evaluate(() => (window as unknown as OrderWindow).update(8));
    await page.locator('button').click();
    assert.equal(await prior.evaluate((el) => el.isConnected), false, mode);
    assert.equal(await page.locator('output').textContent(), '9', mode);
    assert.deepEqual(
      await page.evaluate(() => (window as unknown as OrderWindow).calls.slice(2)),
      [[9, 'order-quantity']],
      mode,
    );
    assert.equal(
      await page.locator('order-quantity').evaluate((el) => {
        el.replaceChildren('Updated');
        return el.shadowRoot?.querySelector('slot')?.assignedNodes()[0]?.textContent;
      }),
      'Updated',
    );
    console.log('PASS', page.context().browser()?.browserType().name(), mode, 'order controls');
  }
}
