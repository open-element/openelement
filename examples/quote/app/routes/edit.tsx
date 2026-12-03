import { definePage, redirect, type PagePropsContext } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';
import '../islands/quote-editor.tsx';
export function loader(ctx: { request: Request }) {
  const quantity = new URL(ctx.request.url).searchParams.get('quantity') === '0' ? 0 : 1;
  return { product: 'Notebook', price: unitPrice, quantity };
}
export function action(ctx: { formData: FormData }): never {
  const quantity = Number(ctx.formData.get('quantity'));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 3)
    throw redirect('/edit?error=invalid');
  throw redirect(`/edit?total=${calculate(unitPrice, quantity)}`);
}
export function Page(props: { product: string; price: number; quantity: number; result: string }) {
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
export default definePage(Page, {
  renderIntent: { mode: 'dynamic' },
  props({ data, request }: PagePropsContext<{ product: string; price: number; quantity: number }>) {
    return {
      ...data!,
      result: request ? (new URL(request.url).searchParams.get('total') ?? '') : '',
    };
  },
});
