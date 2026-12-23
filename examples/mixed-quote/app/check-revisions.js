import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { publicQuote } from './quote-snapshot.js';
import current from './dist/server/index.js';
import candidate from './candidate/server/index.js';
import { eventHandler } from './entry.js';

const currentServe = eventHandler(current);
const candidateServe = eventHandler(candidate);

/**
 * Remove HTML comments with a linear scan that follows the HTML tokenizer's
 * comment endings (`<!-->`, `<!--->`, `-->` and `--!>`). An unterminated comment
 * runs to the end of the document. The scan repeats until it finds no opener,
 * because removing one comment can join its neighbours into a new `<!--`.
 */
function stripHtmlComments(html) {
  let current = html;
  for (;;) {
    let out = '';
    let index = 0;
    let removed = false;
    while (index < current.length) {
      const start = current.indexOf('<!--', index);
      if (start === -1) {
        out += current.slice(index);
        break;
      }
      removed = true;
      out += current.slice(index, start);
      const at = start + 4;
      if (current.startsWith('>', at)) {
        index = at + 1;
        continue;
      }
      if (current.startsWith('->', at)) {
        index = at + 2;
        continue;
      }
      const normalEnd = current.indexOf('-->', at);
      const bangEnd = current.indexOf('--!>', at);
      if (normalEnd === -1 && bangEnd === -1) return out;
      if (bangEnd !== -1 && (normalEnd === -1 || bangEnd < normalEnd)) {
        index = bangEnd + 4;
      } else {
        index = normalEnd + 3;
      }
    }
    if (!removed) return current;
    current = out;
  }
}

async function check(serve, path, total) {
  const response = await serve({ req: new Request('http://localhost' + path) });
  assert.equal(response.status, 200, path);
  const body = await response.text();
  const html = stripHtmlComments(body);
  const totals = [...html.matchAll(/>Total: (\d+)</g)].map((match) => Number(match[1]));
  assert.deepEqual(totals, path.startsWith('/stream/') ? [total, total] : [total], path);
  return body;
}

await check(currentServe, '/lit/2', 20);
const tags = ['quote-lines', 'quote-total'];
const definitions = tags.map((tag) => customElements.get(tag));
assert(definitions.every(Boolean));
await Promise.all([
  check(currentServe, '/stream/3', 30),
  check(candidateServe, '/lit/2', 34),
  check(candidateServe, '/stream/3', 51),
  check(currentServe, '/4', 40),
  check(candidateServe, '/4', 68),
]);
await check(currentServe, '/lit/2', 20);
await check(currentServe, '/2', 20);
tags.forEach((tag, index) => assert.equal(customElements.get(tag), definitions[index]));

// Documents can request either build's modules throughout a rollout or rollback.
const retained = new Map();
async function revision(directory, serve) {
  const manifest = JSON.parse(await readFile(directory + '/publish-manifest.json', 'utf8'));
  assert.equal(manifest.complete, true);
  const paths = new Set();
  for (const { path, sha256 } of manifest.files) {
    if (!path.endsWith('.js')) continue;
    const bytes = await readFile(directory + '/' + path);
    assert.equal(hash('sha256', bytes), sha256, path);
    if (retained.has(path)) assert.equal(retained.get(path), sha256, path);
    retained.set(path, sha256);
    paths.add('/' + path);
  }

  let renders = 0;
  const cache = publicQuote(
    (args) => {
      renders++;
      return serve(args);
    },
    'http://localhost',
    { shareStreams: true },
  );
  return async (total) => {
    const html = await check(({ req }) => cache.handle(req, assert.fail), '/stream/2', total);
    assert.equal(renders, 1, directory);
    const entries = Array.from(html.matchAll(/ (?:data-entry|src)="([^"]+)"/g), (m) => m[1]);
    assert.equal(new Set(entries).size, 3);
    for (const entry of entries) assert(paths.has(entry), entry);
    return html;
  };
}

const original = await revision('dist', currentServe);
const next = await revision('candidate', candidateServe);
const [first, second] = await Promise.all([original(20), next(34)]);
assert.equal(await next(34), second);
assert.equal(await original(20), first);
