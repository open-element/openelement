import { computed, onConnect, signal } from '@openelement/element';

/**
 * The left lane of "Two Lanes, One DOM": a compiled light-DOM `oe element`
 * with TSX + signals. It echoes examples/mixed-quote: server-owned price,
 * client quantity, a computed total and a native range control. State syncs
 * with the Lit lane through one bubbling CustomEvent; the two lanes never
 * import each other.
 */
export const openElement = {
  root: 'light',
  hydrate: 'visible',
  ssr: true,
  properties: {
    price: { default: 24 },
    lang: { default: 'en' },
  },
};

interface QuoteDetail {
  quantity: number;
  total: number;
  source: 'element' | 'lit';
}

export default function QuoteLane(props: { price: number; lang: string }) {
  const quantity = signal(3);
  const total = computed(() => quantity.value * props.price);

  onConnect((env) => {
    const host = env.host as HTMLElement;
    if (host.dataset.quoteWired === 'true') return;
    host.dataset.quoteWired = 'true';

    const emit = (next: number) => {
      quantity.value = next;
      host.dispatchEvent(
        new globalThis.CustomEvent('oe-quote-change', {
          detail: { quantity: next, total: total.value, source: 'element' } satisfies QuoteDetail,
          bubbles: true,
          composed: true,
        }),
      );
    };
    // The Lit lane is a sibling, so its bubbling event reaches document — not
    // this host. One document-level listener closes the loop; `source` stops
    // our own event from re-entering.
    host.ownerDocument.addEventListener('oe-quote-change', (event: Event) => {
      const detail = (event as CustomEvent<QuoteDetail>).detail;
      if (!detail || detail.source !== 'lit') return;
      quantity.value = detail.quantity;
    });

    const buttons = host.querySelectorAll<HTMLButtonElement>('[data-quote-step]');
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const delta = globalThis.Number(button.dataset.quoteStep ?? '0');
        emit(globalThis.Math.min(12, globalThis.Math.max(1, quantity.value + delta)));
      });
    }
    const range = host.querySelector<HTMLInputElement>('[data-quote-range]');
    range?.addEventListener('input', () => {
      emit(globalThis.Math.min(12, globalThis.Math.max(1, globalThis.Number(range.value))));
    });
  });

  return (
    <section class='oe-lane oe-lane-element' data-lane='element'>
      <div class='flex flex-wrap items-center justify-between gap-2'>
        <span class='oe-lane-tag'>oe element · light DOM · signals</span>
        <span class='badge' data-variant='secondary'>
          {props.lang === 'zh' ? '左轨：编译的原生元素' : 'Left lane: compiled native element'}
        </span>
      </div>
      <h3>{props.lang === 'zh' ? '实时配置报价' : 'Live configuration quote'}</h3>
      <p>
        {props.lang === 'zh'
          ? '服务端给出单价，浏览器只接管数量与合计。变更通过一个冒泡事件同步给右轨。'
          : 'The server owns the unit price; the browser takes over quantity and total. Changes travel to the right lane as one bubbling event.'}
      </p>
      <div class='oe-lane-controls'>
        <button
          type='button'
          class='btn'
          data-variant='outline'
          data-size='icon-sm'
          data-quote-step='-1'
          aria-label={props.lang === 'zh' ? '减少数量' : 'Decrease quantity'}
        >
          −
        </button>
        <input
          class='oe-range'
          type='range'
          min='1'
          max='12'
          step='1'
          value={quantity.value}
          data-quote-range
          aria-label={props.lang === 'zh' ? '数量' : 'Quantity'}
        />
        <button
          type='button'
          class='btn'
          data-variant='outline'
          data-size='icon-sm'
          data-quote-step='1'
          aria-label={props.lang === 'zh' ? '增加数量' : 'Increase quantity'}
        >
          +
        </button>
        <span class='oe-quote-qty'>
          × <strong>{quantity.value}</strong>
        </span>
      </div>
      <div class='oe-lane-total'>
        <span>
          {props.lang === 'zh' ? `单价 $${props.price} · 合计` : `$${props.price} each · total`}
        </span>
        <output class='oe-quote-total' data-quote-total aria-live='polite'>
          ${total.value}
        </output>
      </div>
      <p class='oe-lane-note'>
        {props.lang === 'zh'
          ? '没有框架运行时：这是编译器生成的原生 Custom Element。'
          : 'No framework runtime: this is a compiler-generated native Custom Element.'}
      </p>
    </section>
  );
}
