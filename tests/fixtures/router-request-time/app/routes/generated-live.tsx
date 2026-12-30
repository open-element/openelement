/**
 * M11-2 request-time generated page: a direct page renders the generated
 * function island host on the request-time channel.
 */
import { fail, type OpenElementActionFailure } from '@openelement/router';
import type { PageProps } from '@openelement/router';
import '../components/generated-page-live.tsx';

interface GeneratedActionData {
  notice?: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — generated live page' };

export function loader() {
  return {
    title: 'Generated page — request time',
    dataNote: 'served from dist/server',
    count: 3,
    enabled: true,
  };
}

export function action(ctx: { formData: FormData }): OpenElementActionFailure<GeneratedActionData> {
  const value = String(ctx.formData.get('value') ?? '');
  if (value === '') {
    return fail(422, { notice: 'generated action: value required' });
  }
  return fail(422, { notice: `generated action: ${value}` });
}

export default function GeneratedLiveRoute({
  data,
  actionData,
}: PageProps<typeof loader, typeof action>) {
  const pageData = data!;
  const actionNotice = (actionData as GeneratedActionData | undefined)?.notice;
  const title = pageData.title ?? 'Generated page — request time';
  const dataNote = actionNotice ?? pageData.dataNote ?? '';
  const count = pageData.count ?? 0;
  const enabled = pageData.enabled ?? false;
  return (
    <generated-page-live
      title={title}
      dataNote={dataNote}
      count={count}
      enabled={enabled}
    ></generated-page-live>
  );
}
