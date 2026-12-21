import assert from 'node:assert/strict';
import { once } from 'node:events';
import { get as httpGet } from 'node:http';

const url = 'http://127.0.0.1:41927/stream/2';
const mode = process.argv[2];
const expected = Number(process.argv[3] ?? 20);
const start = performance.now();
async function get(headers) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-encoding'), 'identity');
  return response;
}
async function prefix(count = 1) {
  const response = await get();
  assert.equal(response.headers.get('x-renders'), String(count));
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let html = '';
  while (!html.includes('</script>')) {
    const part = await reader.read();
    assert(!part.done);
    html += part.value;
  }
  assert(!html.includes('</main>'));
  return { reader, html, ms: Math.round(performance.now() - start) };
}
async function finish({ reader, html }) {
  for (;;) {
    const part = await reader.read();
    if (part.done) return html;
    html += part.value;
  }
}
async function hit(count) {
  const response = await get();
  assert.equal(response.headers.get('x-renders'), String(count));
  const html = await response.text();
  assert(html.includes('Total: ' + expected + '<!--'));
  assert(html.includes('</quote-total>') && html.endsWith('</main></html>'));
  return html;
}
// A TCP reset is observable by the direct server. A local dev proxy can
// keep its own upstream connection open after the browser disconnects.
async function resetAfterPrefix(count) {
  const req = httpGet(url, { agent: false, signal: AbortSignal.timeout(8000) });
  const [res] = await once(req, 'response');
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['x-renders'], String(count));
  let html = '';
  for await (const part of res.setEncoding('utf8')) {
    html += part;
    if (html.includes('</script>')) {
      assert(!html.includes('</main>'));
      res.socket.resetAndDestroy();
      return;
    }
  }
  assert.fail('Expected a prefix before EOF');
}

if (mode === 'disconnect') {
  await resetAfterPrefix(1);
  await new Promise((resolve) => setTimeout(resolve, 1800));
  const remaining = await prefix(2);
  await resetAfterPrefix(2);
  const html = await finish(remaining);
  assert.equal(await hit(2), html);
  console.log('Last reset discarded the first render. Shared reset preserved the second.');
} else if (mode === 'cold') {
  const first = await prefix();
  const clients = await Promise.all(Array.from({ length: 10 }, () => prefix()));
  await first.reader.cancel();
  clients.push(await prefix());
  const pages = await Promise.all(clients.map(finish));
  assert.equal(new Set(pages).size, 1);
  assert.equal(await hit(1), pages[0]);
  console.log({
    mode,
    first: first.ms,
    lastPrefix: clients.at(-1).ms,
    complete: pages.length,
    elapsed: Math.round(performance.now() - start),
  });
} else if (mode === 'restart') {
  const html = await hit(0);
  const entries = [...html.matchAll(/(?:data-entry|src)="([^"]+)"/g)];
  assert.equal(entries.length, 3);
  for (const [, entry] of entries) {
    const asset = await fetch(new URL(entry, url));
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /javascript/);
    await asset.body.cancel();
  }
  for (const headers of [
    { cookie: 'user=1' },
    { authorization: 'Bearer local' },
    { 'cache-control': 'no-cache' },
  ]) {
    const response = await get(headers);
    assert(!response.headers.has('x-renders'));
    await response.body.cancel();
  }
  assert.equal(await hit(0), html);
  console.log('restart hit, zero renders');
} else if (mode === 'stale') {
  const pages = await Promise.all(Array.from({ length: 12 }, () => get()));
  const html = await Promise.all(pages.map((r) => r.text()));
  assert.equal(new Set(html).size, 1);
  assert(performance.now() - start < 1500);
  assert(pages.every((r) => r.headers.get('x-renders') === '1'));
  await new Promise((resolve) => setTimeout(resolve, 1800));
  assert.equal(await hit(1), html[0]);
  console.log('12 stale hits, one refresh');
} else assert.fail('Use cold, restart, stale or disconnect');
