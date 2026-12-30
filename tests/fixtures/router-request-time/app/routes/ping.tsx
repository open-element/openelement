/**
 * /ping — named-only actions route exercising ADR-0121 protocol edges.
 */
import {
  fail,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import '../components/page-ping.tsx';

interface PingActionData {
  error?: string;
  intent?: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — ping' };

export function loader(ctx: { request: Request }) {
  return { moved: new URL(ctx.request.url).searchParams.get('moved') ?? '' };
}

export const actions = {
  ping(ctx: { formData: FormData }): OpenElementActionFailure<PingActionData> | void {
    const intent = String(ctx.formData.get('intent') ?? '');
    if (intent !== 'ping') {
      return fail(422, { error: 'intent missing', intent } satisfies PingActionData);
    }
    // Success returns nothing: the default PRG target applies (ADR-0121 §4).
  },
  mv307(): never {
    throw redirect('/ping?moved=1', 307);
  },
  raw(): Response {
    return new Response('<h1>raw</h1>', {
      headers: { 'content-type': 'text/html' },
    });
  },
};

export default function PingRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof actions>) {
  const action = actionData as PingActionData | undefined;
  const movedText = `moved=${data!.moved}`;
  const hasError = action?.error ? 1 : 0;
  return <ping-page movedText={movedText} hasError={hasError}></ping-page>;
}
