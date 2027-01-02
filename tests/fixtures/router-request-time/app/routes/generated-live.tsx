import { fail } from '@openelement/router';
import type { ActionContext, PageProps } from '@openelement/router';
import GeneratedPageLiveCard from '../components/generated-page-live.tsx';

interface GeneratedLiveData {
  title: string;
  dataNote: string;
  count: number;
  enabled: boolean;
}

interface GeneratedLiveActionData {
  notice: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — generated live page' };

export function loader(): GeneratedLiveData {
  return {
    title: 'Generated page — request time',
    dataNote: 'served from dist/server',
    count: 3,
    enabled: true,
  };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const value = String(form.get('value') ?? '');
  if (value === '') {
    return fail(422, { notice: 'generated action: value required' } satisfies GeneratedLiveActionData);
  }
  return fail(422, { notice: `generated action: ${value}` } satisfies GeneratedLiveActionData);
}

export default function GeneratedLiveRoute({
  data,
  actionData,
}: PageProps<GeneratedLiveData, GeneratedLiveActionData>) {
  const page = data ?? {
    title: 'Generated page — request time',
    dataNote: 'served from dist/server',
    count: 3,
    enabled: true,
  };
  return (
    <GeneratedPageLiveCard
      title={page.title}
      dataNote={actionData?.notice ?? page.dataNote}
      count={page.count}
      enabled={page.enabled}
    />
  );
}
