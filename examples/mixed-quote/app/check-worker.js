import assert from 'node:assert/strict';

const base = 'http://127.0.0.1:41922';
async function check(suffix, encoding, expected = 'identity') {
  const url = base + '/stream/2' + suffix;
  const response = await fetch(url, {
    headers: { 'accept-encoding': encoding },
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-encoding'), expected);
  assert.match(response.headers.get('vary'), /\baccept-encoding\b/i);
  assert.match(response.headers.get('content-type'), /text\/html/);
  let html = '';
  let ready;
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    html += part;
    if (expected === 'identity' && ready === undefined && html.includes('</script>')) {
      assert(!html.includes('</main>'), 'Received a buffered page at ' + url);
      ready = performance.now();
    }
  }
  // The sample waits 1500 ms for the second quote. Avoid relying on packet boundaries.
  if (expected === 'identity')
    assert(
      ready !== undefined && performance.now() - ready > 500,
      'Expected a delayed second quote',
    );
  assert.equal(html.match(/<section /g)?.length, 2);
  assert(html.endsWith('</main></html>'));
  const entries = [...html.matchAll(/ (?:data-entry|src)="([^"]+)"/g)];
  assert.equal(entries.length, 3);
  for (const [, entry] of entries) {
    const asset = await fetch(new URL(entry, url));
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /javascript/);
    await asset.body.cancel();
  }
}

await Promise.all([
  check('', 'gzip, identity;q=0', 'gzip'),
  check('?repeat', 'br, *;q=0.000', 'br'),
  check('?repeat=lit', 'gzip, *;q=0, identity;q=0.5'),
]);
for (const encoding of ['gzip', 'br', 'identity']) {
  await Promise.all(['', '?repeat', '?repeat=lit'].map((suffix) => check(suffix, encoding)));
}
const head = await fetch(base + '/stream/2', { method: 'HEAD' });
assert.equal(head.status, 200);
assert.equal(head.body, null);
assert.equal((await fetch(base + '/stream/0')).status, 404);
const ordinary = await fetch(base + '/lit/2', { headers: { 'accept-encoding': 'gzip' } });
assert.equal(ordinary.status, 200);
assert.equal(ordinary.headers.get('content-encoding'), 'gzip');
console.log(
  'All twelve responses, encoding negotiation, entries, HEAD, 404 and the ordinary Lit route passed.',
);
