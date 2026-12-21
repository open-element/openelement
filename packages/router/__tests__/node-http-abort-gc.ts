// Run with --expose-gc outside the test runner so the handler can drop its Request.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, type AddressInfo } from 'node:net';
import { setImmediate } from 'node:timers/promises';
import { serveFetch } from '../src/internal/node-http.ts';

for (const streaming of [false, true]) {
  const entered = Promise.withResolvers<AbortSignal>();
  const cancelled = Promise.withResolvers<void>();
  const server = serveFetch({
    hostname: '127.0.0.1',
    port: 0,
    handler({ signal }) {
      entered.resolve(signal);
      if (!streaming) return new Promise<Response>(() => {});
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1]));
          },
          cancel: () => cancelled.resolve(),
        }),
      );
    },
  });
  await once(server, 'listening');
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n\r\n');
  if (streaming) await once(socket, 'data');
  const signal = await entered.promise;
  assert(globalThis.gc);
  await setImmediate();
  globalThis.gc();
  await setImmediate();
  globalThis.gc();
  assert.equal(signal.aborted, false);
  const aborted = once(signal, 'abort');
  socket.destroy();
  await aborted;
  if (streaming) await cancelled.promise;
  await new Promise<void>((resolve) => server.close(() => resolve()));
}
