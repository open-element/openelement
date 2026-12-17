/**
 * consumer-packaged-element-shadow-leg.ts — the packed shadow-root generated
 * island staging leg of the packed-Element consumer proof
 * (tools/release/consumer-packaged-element.ts).
 *
 * Builds the packed generated lane the S3 assertions need: a shadow-root
 * generated island with a compiler-emitted host producer, a Node SSR artifact
 * (packed compiler + packed shell), a browser bundle with an external source
 * map, and the served pages/mutation probes. It returns the two facts the
 * per-engine browser matrix asserts on.
 */

import { strict as assert } from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { assertAuthoredSourceMap } from './consumer-packaged-source-maps.ts';
import { runConsumerOrThrow } from './consumer-packaged-process.ts';

/** Inputs owned by the entry: the scratch trees. */
interface PackedShadowStageInput {
  author: string;
  consumer: string;
}

/** The staged facts the browser matrix reads. */
interface PackedShadowStageResult {
  serverHostHtml: string;
  shadowMapEvidence: { matchingSegments: number; totalSegments: number };
}

/** See the file header; stages the packed shadow island leg. */
export async function stagePackedShadowLeg(
  input: PackedShadowStageInput,
): Promise<PackedShadowStageResult> {
  const { author, consumer } = input;
  await writeFile(
    join(author, 'proof-shadow.tsx'),
    `// The generated lane's island policy statement (no router is installed).
function defineIslandConfig(config) { return config; }
export const openElement = defineIslandConfig({
tag: 'proof-shadow',
hydrate: 'load',
ssr: true,
root: 'shadow',
properties: {
title: { default: '' },
count: { default: 0 },
open: { default: true },
items: {
  attribute: false,
  default: [
    { id: 'a', label: 'A' },
    { id: 'b', label: 'B' },
    { id: 'c', label: 'C' },
  ],
},
},
});

export default function ProofShadow(props: {
title: string;
count: number;
open: boolean;
items: Array<{ id: string; label: string }>;
}) {
return (
<article id="proof-shadow-card" data-kind="packed-shadow">
  <h1 id="shadow-title">{props.title}</h1>
  <p id="shadow-count">{props.count}</p>
  {props.open ? <p id="shadow-condition">open</p> : null}
  <ul id="shadow-list">
    {props.items.map((item) => (
      <li key={item.id} data-key={item.id}>{item.label}</li>
    ))}
  </ul>
  <input id="shadow-field" value="server" />
</article>
);
}
`,
  );
  const probeFile = join(
    author,
    'node_modules/@openelement/element/src/internal/compiled/runtime/observability.js',
  );
  assert(
    await stat(probeFile).then(
      () => true,
      () => false,
    ),
    `packed diagnostic probe file must exist: ${probeFile}`,
  );
  await writeFile(
    join(author, 'register-shadow.js'),
    `import ProofShadow from './proof-shadow.tsx';
import { runtimeProbe } from './node_modules/@openelement/element/src/internal/compiled/runtime/observability.js';
customElements.define('proof-shadow', ProofShadow);
// LOCAL diagnostic only (internal test hook, not API): the packed shell's
// recipe/bindings primitives increment the same counters, so live owner/
// subscription deltas can be observed if the module instance is shared.
window.__oeProbe = runtimeProbe;`,
  );
  const shadowSitePlugin = `element({generatedElementSite: (moduleId) => moduleId.includes('proof-shadow.tsx') ? { tag: 'proof-shadow', root: 'shadow' } : null})`;
  await writeFile(
    join(author, 'vite.shadow.config.js'),
    `import {writeFileSync} from 'node:fs';
import {element} from '@openelement/compiler/vite';
export default {
plugins: [
${shadowSitePlugin},
{name:'proof-shadow-module-boundary',generateBundle(){for(const id of this.getModuleIds()){if(/compiler|router\\/src\\/(?:vite|cli)|node:/.test(id))this.error('Browser tooling leak: '+id)}}},
{name:'proof-shadow-emitted-capture',enforce:'post',transform(code,id){if(id.includes('proof-shadow.tsx'))writeFileSync(${JSON.stringify(join(author, 'captured-shadow-module.js'))},code)}},
],
build:{sourcemap:true, minify:false, lib:{entry:'register-shadow.js',formats:['es'],fileName:'shadow'}},
};`,
  );
  await runConsumerOrThrow(
    'node',
    ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.shadow.config.js'],
    author,
  );
  await writeFile(
    join(author, 'ssr-shadow-entry.js'),
    `import {ProofShadow__ssrHost} from './proof-shadow.tsx';
export function renderShadow() {
// Canonical host-attribute input only: the same standard SSR product path the
// router build uses; no fabricated property seed.
return ProofShadow__ssrHost(undefined, undefined, [['title', 'server title'], ['count', '2']]);
}
export function renderSeededShadow() {
return ProofShadow__ssrHost({items: [{id: 's', label: 'SEED'}]}, undefined, [['title', 'seeded title']]);
}
`,
  );
  await writeFile(
    join(author, 'vite.shadow-ssr.config.js'),
    `import {element} from '@openelement/compiler/vite';
export default {
plugins: [${shadowSitePlugin}],
ssr: { noExternal: true },
build:{ssr:'ssr-shadow-entry.js', outDir:'dist-ssr', sourcemap:true, minify:false, emptyOutDir:true, rollupOptions:{output:{format:'es', entryFileNames:'ssr-shadow-entry.js'}}},
};`,
  );
  await runConsumerOrThrow(
    'node',
    ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.shadow-ssr.config.js'],
    author,
  );
  const shadowJs = await readFile(join(author, 'dist/shadow.js'), 'utf8');
  const shadowMap = JSON.parse(
    await readFile(join(author, 'dist/shadow.js.map'), 'utf8'),
  ) as unknown;
  // The packed compiler plugin's own emitted module is the artifact the S3
  // no-__partProgram fact is about (the browser bundle legitimately carries the
  // packed shell/runtime it imports). The config's post-transform capture plugin
  // writes exactly the code the packed compiler emitted for this module.
  const emittedShadow = await readFile(join(author, 'captured-shadow-module.js'), 'utf8');
  assert(
    emittedShadow.includes('ProofShadow__ssrHost'),
    'packed compiler must emit the shadow host producer export',
  );
  assert(
    !emittedShadow.includes('__partProgram'),
    'packed generated shadow module must not carry __partProgram',
  );
  assert(
    !emittedShadow.includes('customElements'),
    'packed generated module must not register the element itself',
  );
  assert(
    ts
      .preProcessFile(shadowJs)
      .importedFiles.every(
        ({ fileName }) =>
          !/workspace:|@openelement\/(?:router|compiler)\/(?:vite|cli)|^node:/.test(fileName),
      ),
    'packed generated shadow browser artifact boundary',
  );
  const shadowMapEvidence = assertAuthoredSourceMap(shadowMap, 'proof-shadow.tsx', 10);
  const ssrModule = (await import(
    pathToFileURL(join(author, 'dist-ssr/ssr-shadow-entry.js')).href
  )) as { renderShadow: () => unknown; renderSeededShadow: () => string };
  const serverHostHtml = ssrModule.renderShadow();
  assert(
    typeof serverHostHtml === 'string' &&
      serverHostHtml.includes('<template shadowrootmode="open">') &&
      serverHostHtml.includes('server title') &&
      serverHostHtml.includes('>2<'),
    'packed compiler+shell must emit the shadow host DSD server markup',
  );
  const shadowPage = `<!doctype html><html><head><meta charset="utf-8"></head><body>${
    serverHostHtml as string
  }<script>
(function () {
var host = document.querySelector('proof-shadow');
var shadow = host.shadowRoot;
var input = shadow.querySelector('#shadow-field');
var records = [];
window.__s3 = {
records: records,
preHost: host.outerHTML,
preShadow: shadow.innerHTML,
typed: 'typed before activation',
input: input,
reset: function () { records.length = 0; }
};
input.value = window.__s3.typed;
input.focus();
input.setSelectionRange(2, 7);
var observe = function (target) {
var observer = new MutationObserver(function (entries) {
  for (var i = 0; i < entries.length; i++) {
    records.push({
      type: entries[i].type,
      added: [].slice.call(entries[i].addedNodes),
      removed: [].slice.call(entries[i].removedNodes)
    });
  }
});
observer.observe(target, {
  subtree: true,
  childList: true,
  attributes: true,
  characterData: true
});
return observer;
};
observe(host);
observe(shadow);
})();
</script><script type="module" src="/shadow.js"></script></body></html>`;
  await writeFile(join(consumer, 'shadow.js'), shadowJs);
  await writeFile(join(consumer, 'shadow.js.map'), JSON.stringify(shadowMap));
  await writeFile(join(consumer, 'shadow-s3.html'), shadowPage);
  // M12-S3 mismatch negative: the SAME document plus one pre-activation
  // corruption of the claimed root's static-attribute seed. The probe script
  // is injected ahead of the deferred module, so it runs after the parser has
  // adopted the DSD template and before the generated claim: the claim walks
  // corrupted bytes, exactly the drift the static-seed rule exists to catch.
  // The control is the same builder with a no-op corruption (set the value
  // back to itself), so "the same page without the corruption claims cleanly"
  // is byte-identical except for that one statement.
  const mismatchProbe = (corruption: string) => `<script>
(function () {
var host = document.querySelector('proof-shadow');
var shadow = host.shadowRoot;
var card = shadow.querySelector('#proof-shadow-card');
var declaredKind = card.getAttribute('data-kind');
window.__m3 = {
declaredKind: declaredKind,
shadowHtml: shadow.innerHTML,
errors: [],
records: []
};
// Fail-closed evidence: the shell rethrows when no onError handler is
// registered, so the refusal reaches the page as an uncaught coded error.
window.addEventListener('error', function (event) {
var error = event.error;
window.__m3.errors.push({
  name: error && error.name,
  code: error && error.code,
  phase: error && error.phase,
  severity: error && error.severity,
  recoverable: error && error.recoverable,
  message: String((error && error.message) || event.message)
});
});
var observer = new MutationObserver(function (entries) {
for (var i = 0; i < entries.length; i++) window.__m3.records.push(entries[i].type);
});
${corruption}
// Observe AFTER the corruption so the log is claim-period writes only.
observer.observe(shadow, {
subtree: true,
childList: true,
attributes: true,
characterData: true
});
})();
</script>`;
  const mismatchDocument = (corruption: string) =>
    shadowPage.replace(
      '<script type="module" src="/shadow.js"></script>',
      `${mismatchProbe(corruption)}<script type="module" src="/shadow.js"></script>`,
    );
  // Corrupt exactly one static attribute VALUE on the claimed root. The
  // emitted claim declares this element's static set as
  // `[{id}, {data-kind}]` and compares values exactly
  // (`staticAttributeSeedMismatch`), so appending a suffix trips that arm and
  // nothing else: the attribute is not queried, not reflected, and no other
  // rule looks at it.
  await writeFile(
    join(consumer, 'shadow-mismatch.html'),
    mismatchDocument(`card.setAttribute('data-kind', declaredKind + '-corrupt');`),
  );
  await writeFile(
    join(consumer, 'shadow-mismatch-control.html'),
    mismatchDocument(`card.setAttribute('data-kind', declaredKind);`),
  );
  const seededHtml = ssrModule.renderSeededShadow();
  assert.match(seededHtml, /data-oe-prop-seed=/, 'packed producer emitted the real prop seed');
  for (const corrupt of [false, true]) {
    await writeFile(
      join(consumer, corrupt ? 'shadow-seed-mismatch.html' : 'shadow-seed.html'),
      `<!doctype html><meta charset="utf-8">${seededHtml}<script>
const host = document.querySelector('proof-shadow');
const seedName = 'data-oe-prop-seed';
const seed = host.getAttribute(seedName);
const initialRow = host.shadowRoot.querySelector('#shadow-list li');
const initialShadow = host.shadowRoot.innerHTML;
const errors = [];
addEventListener('error', event => errors.push(event.error?.code ?? event.message));
if (${corrupt}) host.setAttribute(seedName, '{"undeclared":true}');
const mutations = [];
const observer = new MutationObserver(records => mutations.push(...records.map(record => record.type)));
observer.observe(host.shadowRoot, {subtree: true, childList: true, characterData: true, attributes: true});
window.__wire = {host, seedName, seed, initialRow, initialShadow, errors, mutations};
</script><script type="module" src="/shadow.js"></script>`,
    );
  }
  console.log(
    `PASS packed S3 build: generated module ${shadowJs.length}B, SSR host ${(serverHostHtml as string).length}B, ` +
      `source map ${shadowMapEvidence.matchingSegments}/${shadowMapEvidence.totalSegments} authored segments`,
  );
  return { serverHostHtml, shadowMapEvidence };
}
