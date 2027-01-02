import { redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import ComboboxPage from '../components/page-combobox.tsx';

interface ComboboxData {
  selected: string;
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — zag combobox' };

export function loader(ctx: LoaderContext): ComboboxData {
  return { selected: ctx.searchParams.get('selected') ?? '' };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const fruit = String(form.get('fruit') ?? '').trim();
  return redirect(`/combobox?selected=${encodeURIComponent(fruit)}`);
}

export default function ComboboxRoute({ data }: PageProps<ComboboxData>) {
  return <ComboboxPage selectedEcho={`selected=${data?.selected ?? ''}`} />;
}
