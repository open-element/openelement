/**
 * /regions — data-open-region / data-open-preserve morph semantics (ADR-0121 §8).
 */
import {
  fail,
  redirect,
  type OpenElementActionFailure,
  type PageProps,
} from '@openelement/router';
import '../components/page-regions.tsx';

interface RegionActionData {
  error?: string;
  message?: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — regions' };

export function loader(ctx: { request: Request }) {
  return { echoed: new URL(ctx.request.url).searchParams.get('echoed') ?? '' };
}

export function action(
  ctx: { formData: FormData },
): OpenElementActionFailure<RegionActionData> {
  const message = String(ctx.formData.get('message') ?? '').trim();
  if (!message) {
    return fail(422, { error: 'message is required', message } satisfies RegionActionData);
  }
  throw redirect(`/regions?echoed=${encodeURIComponent(message)}`);
}

export default function RegionsRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof action>) {
  const action = actionData as RegionActionData | undefined;
  const bannerText = `echo=${data!.echoed}`;
  const message = action?.message ?? '';
  const hasError = action?.error ? 1 : 0;
  return (
    <regions-page bannerText={bannerText} message={message} hasError={hasError}></regions-page>
  );
}
