import { redirect, type PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';
import '../components/quote-editor.tsx';
export const render = 'dynamic';
export function loader(ctx: { request: Request }) {
  const url = new URL(ctx.request.url);
  const quantity = url.searchParams.get('quantity') === '0' ? 0 : 1;
  return {
    product: 'Notebook',
    price: unitPrice,
    quantity,
    result: url.searchParams.get('total') ?? '',
  };
}
export function action(ctx: { formData: FormData }): never {
  const quantity = Number(ctx.formData.get('quantity'));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 3)
    throw redirect('/edit?error=invalid');
  throw redirect(`/edit?total=${calculate(unitPrice, quantity)}`);
}
export default function Page({ data }: PageProps<typeof loader>) {
  const props = data!;
  if (props.quantity < 1)
    return (
      <main>
        <h1>Invalid quote</h1>
      </main>
    );
  const total = calculate(props.price, props.quantity);
  return (
    <main>
      <h1>Editable quote</h1>
      <p>
        Server price: {props.price}; initial total: {total}
      </p>
      <Terms {...props} />
      <quote-editor price={props.price}></quote-editor>
      <p>Server result: {props.result}</p>
    </main>
  );
}
