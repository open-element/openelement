/**
 * /items — islands in a dynamic list (ADR-0121 §9).
 */
import { redirect } from '@openelement/router';
import type { PageProps } from '@openelement/router';
import '../components/page-items.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — items' };

export function loader(ctx: { request: Request }): { items: string[] } {
  const url = new URL(ctx.request.url);
  return { items: (url.searchParams.get('items') ?? 'a,b').split(',') };
}

export const actions = {
  default(ctx: { formData: FormData }): never {
    const items = String(ctx.formData.get('items') ?? 'a,b');
    throw redirect(`/items?items=${encodeURIComponent('new,' + items)}`);
  },
  reverse(ctx: { formData: FormData }): never {
    const items = String(ctx.formData.get('items') ?? 'a,b').split(',');
    throw redirect(`/items?items=${encodeURIComponent(items.reverse().join(','))}`);
  },
};

export default function ItemsRoute({ data }: PageProps<typeof loader>) {
  const items = data!.items;
  const rows = items.map((id) => ({ id, label: id }));
  const itemsValue = items.join(',');
  return <items-page rows={rows} itemsValue={itemsValue}></items-page>;
}
