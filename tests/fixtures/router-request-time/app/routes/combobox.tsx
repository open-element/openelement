/**
 * /combobox — request-time page hosting the shadow/DSD `zag-combobox` islands.
 * The action PRG-redirects with the submitted value so the e2e spec can assert
 * `selected=<fruit>` after a native (unenhanced) POST.
 */
import { redirect } from '@openelement/router';
import type { PageProps } from '@openelement/router';
import '../components/page-combobox.tsx';

export const render = 'dynamic';
export const head = { title: 'request-time fixture — zag combobox' };

export function loader(ctx: { request: Request }) {
  return { selected: new URL(ctx.request.url).searchParams.get('selected') ?? '' };
}

export function action(ctx: { formData: FormData }): never {
  const fruit = String(ctx.formData.get('fruit') ?? '').trim();
  throw redirect(`/combobox?selected=${encodeURIComponent(fruit)}`);
}

export default function ComboboxRoute({ data }: PageProps<typeof loader>) {
  const selectedEcho = `selected=${data!.selected}`;
  return <combobox-page selectedEcho={selectedEcho}></combobox-page>;
}
