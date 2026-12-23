export const renderTimeoutMs = 30000;

export function acceptsQuote(req, url) {
  return (
    req.url === url &&
    req.method === 'GET' &&
    ![
      'authorization',
      'cookie',
      'range',
      'if-match',
      'if-unmodified-since',
      'if-none-match',
      'if-modified-since',
      'cache-control',
    ].some((name) => req.headers.has(name))
  );
}

// One public quote per build. Keep the request-specific routes on SSR.
export function publicQuote(
  serve,
  origin,
  { now = Date.now, shareStreams = false, storage, onError = console.error } = {},
) {
  const url = new URL('/stream/2', origin).href;
  const store = storage?.(url);
  let snapshot = {};
  let refresh;
  let pending;

  function reset(next) {
    const obsolete = refresh;
    snapshot = next;
    refresh = pending = undefined;
    // Drop only the background reader. An expired-page request may have joined it.
    obsolete?.controller.abort();
  }

  function invalidate() {
    // An explicit purge must report a storage failure to its caller.
    store?.invalidate();
    reset({});
  }

  function publish(previous, chunks, type, size, lease) {
    const time = now();
    if (!store) {
      // Repeated Blob responses retained heap on Node 24. Flatten once
      // and let each Response copy the bounded bytes on a cache hit.
      const body = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
      }
      snapshot = { body, type, time };
      return;
    }
    try {
      store.publish(previous.revision, chunks, type, time, lease);
    } catch (error) {
      // A failed cache write must not truncate an already streamed response.
      onError(error);
    }
  }

  // Each request has its own stream. A fast reader can drive the supplier
  // while another is paused. Above the capture limit stop admitting readers
  // and wait for all remaining streams to request the next chunk.
  function render(previous, capture = true, lease) {
    const source = new AbortController();
    // Node 24 weakly links the signals. Keep the supplier Request through
    // the last reader's departure even if serve only retains its signal.
    const req = new Request(url, { signal: source.signal });
    let complete = false;
    let input;
    const readers = new Set();
    let response;
    // A proxy may keep the connection open. A late join must not extend
    // the life of a stuck render or its background refresh indefinitely.
    const deadline = setTimeout(() => {
      const error = new DOMException('Quote render timed out', 'TimeoutError');
      fail(error);
      stop(error)?.catch(onError);
    }, renderTimeoutMs);
    // A Promise.race per reader retains every cancelled wait until headers
    // arrive. Notify only readers still attached to this render.
    Promise.resolve()
      .then(async () => {
        const result = await serve({
          req,
          onComplete() {
            complete = true;
          },
        });
        // Own the body before waking waiters so the last abort can always cancel it.
        if (source.signal.aborted) await result.body?.cancel(source.signal.reason);
        else input = result.body?.getReader();
        response = result;
        for (const client of readers) client.ready.resolve(result);
      })
      .catch(fail);
    const chunks = [];
    const limit = 16384;
    let size = 0;
    let reading = false;
    let reads = 0;

    function detach() {
      if (pending === subscribe) pending = undefined;
    }

    function leave(client, reason) {
      client.signal.removeEventListener('abort', client.abort);
      readers.delete(client);
      // Resume the other readers without tying cancellation to their next read.
      if (readers.size) return void pump();
      return stop(reason);
    }

    function stop(reason) {
      clearTimeout(deadline);
      detach();
      const cancelled = input?.cancel(reason);
      if (!req.signal.aborted) source.abort(reason);
      return cancelled;
    }

    async function pump() {
      if (reading || !readers.size) return;
      if (size > limit && [...readers].some((client) => !client.waiting)) return;
      if (![...readers].some((client) => client.waiting)) return;
      reading = true;
      try {
        // Empty chunks never reach the byte limit but still allocate queue entries.
        let chunk;
        do {
          // Already-resolved reads can starve disconnects and the render deadline.
          // Count across pulls so small nonempty chunks yield too.
          if (reads === 512) {
            reads = 0;
            await new Promise((resolve) => setTimeout(resolve, 0));
            if (!readers.size) return;
          }
          reads++;
          chunk = await input.read();
          if (!readers.size) return;
        } while (!chunk.done && chunk.value.byteLength === 0);
        const { done, value } = chunk;
        if (!done) {
          if (capture) {
            size += value.byteLength;
            // Buffer.slice() shares memory with the caller on Node.
            if (size <= limit) chunks.push(new Uint8Array(value));
            else detach();
          }
          for (const client of readers) {
            client.waiting = false;
            client.controller.enqueue(new Uint8Array(value));
          }
          return;
        }
        if (capture && complete && size <= limit) {
          const type = response.headers.get('content-type');
          if (readers.size && snapshot === previous) publish(previous, chunks, type, size, lease);
        }
        finish((controller) => controller.close());
      } catch (error) {
        fail(error);
      } finally {
        reading = false;
      }
    }

    function fail(error) {
      if (!response) for (const client of readers) client.ready.reject(error);
      finish((controller) => controller.error(error));
    }

    function finish(settle) {
      clearTimeout(deadline);
      detach();
      for (const client of readers) {
        client.signal.removeEventListener('abort', client.abort);
        settle(client.controller);
      }
      readers.clear();
    }

    async function subscribe(owner) {
      const { signal } = owner;
      const client = { owner, signal, ready: Promise.withResolvers() };
      const stream = new ReadableStream(
        {
          start(controller) {
            client.controller = controller;
            for (const chunk of chunks) controller.enqueue(chunk.slice());
          },
          pull() {
            client.waiting = true;
            return pump();
          },
          cancel: (reason) => leave(client, reason),
        },
        { highWaterMark: 0 },
      );
      readers.add(client);
      client.abort = () => {
        client.ready.reject(signal.reason);
        client.controller.error(signal.reason);
        leave(client, signal.reason)?.catch(() => {});
      };
      signal.addEventListener('abort', client.abort, { once: true });
      let result;
      try {
        if (response) client.ready.resolve(response);
        result = await client.ready.promise;
      } catch (error) {
        signal.removeEventListener('abort', client.abort);
        readers.delete(client);
        if (!readers.size) detach();
        throw error;
      }
      signal.throwIfAborted();
      if (
        result.status !== 200 ||
        !result.body ||
        !result.headers.get('content-type')?.startsWith('text/html') ||
        [...result.headers.keys()].some((name) => name !== 'content-type')
      ) {
        detach();
        // Keep cancellation wired through the body even after opting out
        // of sharing. Each additional reader needs its own producer.
        if (readers.values().next().value !== client) {
          signal.removeEventListener('abort', client.abort);
          return render(previous, false)(owner);
        }
        readers.clear();
        if (!result.body) {
          clearTimeout(deadline);
          signal.removeEventListener('abort', client.abort);
          return result;
        }
        readers.add(client);
        capture = false;
      }
      return new Response(stream, result);
    }
    return subscribe;
  }

  // Workerd ties live I/O to a request. Share completed snapshots by
  // default and let a process host opt into streaming a single render.
  function generate(current, owner, lease) {
    const subscribe = (shareStreams && pending) || render(current, true, lease);
    if (shareStreams) pending = subscribe;
    return subscribe(owner);
  }

  function handle(req, waitUntil) {
    if (!acceptsQuote(req, url)) return serve({ req });

    req.signal.throwIfAborted();
    if (store) {
      try {
        const saved = store.read(snapshot);
        // Another process may have replaced or invalidated this generation.
        if (saved !== snapshot) reset(saved);
      } catch (error) {
        onError(error);
        return serve({ req });
      }
    }
    const time = now();
    // A stalled local supplier can outlive its SQLite claim. Keep already
    // joined readers, but fence that render out of future reads and writes.
    if (refresh?.lease && time >= refresh.lease.expires) reset({ ...snapshot });
    const current = snapshot;
    const age = current.body ? time - current.time : Infinity;
    if (age < 0 || age >= 300000) {
      return generate(current, req).catch((error) => {
        if (req.signal.aborted || error?.name !== 'TimeoutError') throw error;
        return new Response('Quote timed out', {
          status: 504,
          headers: { 'cache-control': 'no-store' },
        });
      });
    }
    if (age >= 60000 && !refresh) revalidate(current, time, waitUntil);
    return new Response(current.body, {
      headers: { 'content-type': current.type ?? current.body.type },
    });
  }

  function revalidate(current, time, waitUntil) {
    let lease;
    try {
      lease = store?.claimRefresh?.(current.revision, time);
      if (lease === null) return;
    } catch (error) {
      onError(error);
      return;
    }
    // Regeneration belongs to the host, independent of the stale reader.
    const owner = new AbortController();
    refresh = { controller: owner, lease };
    const task = generate(current, owner, lease?.owner)
      .then((response) => response.body?.pipeTo(new WritableStream()))
      .catch((error) => {
        if (!owner.signal.aborted || error !== owner.signal.reason) throw error;
      })
      .finally(() => {
        if (refresh?.controller === owner) refresh = undefined;
        if (lease !== undefined) {
          try {
            store.releaseRefresh(lease.owner);
          } catch (error) {
            onError(error);
          }
        }
      });
    waitUntil(task);
  }

  return { handle, invalidate };
}
