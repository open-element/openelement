// Runs inside the disposable consumer. Only this placement opts into Lit SSR.
import { attachPageDescriptor } from '@openelement/router/internal/page';
import { createPageHandler } from '@openelement/router/internal/document';

const bytes = new TextEncoder();
type Fault = 'missing' | 'preflight' | 'late' | 'shoelace';

async function prepare(count: number, version: string, fault?: Fault) {
  const shoelace = fault === 'shoelace';
  const tag = shoelace ? 'sl-button' : 'md-filled-button';
  const fallback = `<${tag}>Buy ${count}</${tag}>`;
  try {
    if (fault === 'missing') throw Error('missing adapter');
    if (!shoelace && version !== '2.4.1') throw Error('unsupported version');
    const { render } = await import('@lit-labs/ssr');
    const { collectResultSync } = await import('@lit-labs/ssr/lib/render-result.js');
    const { html } = await import('lit');
    const component = shoelace
      ? (await import('@shoelace-style/shoelace/dist/components/button/button.js')).default
      : (await import('@material/web/button/filled-button.js')).MdFilledButton;
    if (customElements.get(tag) !== component) throw Error('wrong registered class');
    const template = shoelace
      ? html`<sl-button>Buy ${count}</sl-button>`
      : html`<md-filled-button>Buy ${count}</md-filled-button>`;
    const markup = collectResultSync(render(template, { deferHydration: true }));
    if (fault === 'preflight') throw Error('failed preflight');
    if (!markup.includes('defer-hydration') || !markup.includes('shadowrootmode="open"'))
      throw Error('missing deferred DSD');
    return { markup, reason: null };
  } catch (error) {
    return { markup: fallback, reason: error instanceof Error ? error.message : String(error) };
  }
}

export async function respond(
  request: Request,
  version: string,
  tail: (signal: AbortSignal) => Promise<void>,
  fault?: Fault,
): Promise<{ response: Response; reason: string | null }> {
  const url = new URL(request.url);
  if (request.method === 'POST') {
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
      return { response: new Response(null, { status: 415 }), reason: null };
    const values = (await request.formData()).getAll('count');
    const count = Number(values[0]);
    if (
      values.length !== 1 ||
      !Number.isSafeInteger(count) ||
      count < 1 ||
      String(count) !== values[0]
    )
      return { response: new Response(null, { status: 400 }), reason: null };
    return { response: new Response('Received ' + count), reason: null };
  }
  let reason: string | null = null;
  const page = attachPageDescriptor(async (data: { count: number }) => {
    const result = await prepare(data.count, version, fault);
    reason = result.reason;
    // The isolated probe also exercises focus inside DSD before upgrade.
    if (url.searchParams.has('probe')) return result.markup;
    const enhanced = result.reason ? '' : '<span hidden>' + result.markup + '</span>';
    return `<form action="/buy" method="post"><input type="hidden" name="count" value="${data.count}"><button type="submit">Buy ${data.count}</button>${enhanced}</form>`;
  });
  const handler = createPageHandler(page, {
    load() {
      const count = Number(url.searchParams.get('count'));
      return Number.isSafeInteger(count) && count > 0
        ? { count }
        : new Response(null, { status: 400 });
    },
    render(view) {
      const markup = String(view);
      if (reason) return '<!doctype html>' + markup;
      const work = new AbortController();
      let abort: () => void;
      return new ReadableStream(
        {
          start(controller) {
            abort = () => {
              controller.error(request.signal.reason);
              work.abort(request.signal.reason);
            };
            if (request.signal.aborted) return abort();
            request.signal.addEventListener('abort', abort, { once: true });
            controller.enqueue(
              bytes.encode(
                '<!doctype html><main>' + markup + '<script>import("/material.js")</script>',
              ),
            );
          },
          async pull(controller) {
            try {
              await tail(work.signal);
              if (work.signal.aborted) return;
              if (fault === 'late') throw Error('post-flush failure');
              controller.enqueue(bytes.encode('<p id="done">Complete</p></main>'));
              controller.close();
            } finally {
              request.signal.removeEventListener('abort', abort);
            }
          },
          cancel(reason) {
            request.signal.removeEventListener('abort', abort);
            work.abort(reason);
          },
        },
        { highWaterMark: 0 },
      );
    },
  });
  // createPageHandler returns the framework-neutral HttpHandler
  // `(request, route, next) => Response`. This probe has no router of its own
  // and the page needs no route params, so hand it the route context a host
  // would supply and a fallthrough next the standalone page handler never uses.
  const response = await handler(request, { url, params: {}, searchParams: url.searchParams }, () =>
    Promise.resolve(new Response(null, { status: 404 })),
  );
  return { response, reason };
}
