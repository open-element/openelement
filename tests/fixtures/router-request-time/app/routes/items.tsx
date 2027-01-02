import { redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import ItemsPage from '../components/page-items.tsx';

interface ItemsLoaderData {
  items: string[];
}

export const render = 'dynamic';
export const head = { title: 'request-time fixture — items' };

export function loader(ctx: LoaderContext): ItemsLoaderData {
  const raw = ctx.searchParams.get('items') ?? 'a,b';
  return { items: raw.split(',').filter((item) => item.length > 0) };
}

export async function action(ctx: ActionContext) {
  const form = await ctx.formData();
  const items = String(form.get('items') ?? 'a,b');
  const intent = String(form.get('intent') ?? 'prepend');
  if (intent === 'reverse') {
    const reversed = items.split(',').reverse().join(',');
    return redirect(`/items?items=${encodeURIComponent(reversed)}`);
  }
  return redirect(`/items?items=${encodeURIComponent(`new,${items}`)}`);
}

export default function ItemsRoute({ data }: PageProps<ItemsLoaderData>) {
  const items = data?.items ?? [];
  return (
    <ItemsPage
      rows={items.map((id) => ({ id, label: id }))}
      itemsValue={items.join(',')}
    />
  );
}
