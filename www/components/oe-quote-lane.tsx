import { computed, onConnect, signal, type WritableSignal } from '@openelement/element';
import { QUOTE_QUANTITY_CONTEXT } from './oe-quote-context.tsx';

/**
 * The left lane of "Two Lanes, One DOM": a compiled light-DOM `oe element`
 * with TSX + signals. It reads and writes the shared quantity signal provided
 * by the nearest ancestor `<oe-quote-scope>` over the Community Context
 * Protocol, falling back to local state when rendered standalone.
 */
interface ContextRequestEvent extends Event {
  context: symbol;
  contextTarget: EventTarget;
  callback: (value: WritableSignal<number> | undefined, unsubscribe?: () => void) => void;
  subscribe: boolean;
}

export default function QuoteLane(props: { price: number; lang: string }) {
  const localQuantity = signal(3);
  const shared = signal<WritableSignal<number> | undefined>(undefined);
  const quantity = computed(() => shared.value?.value ?? localQuantity.value);
  const total = computed(() => quantity.value * props.price);

  const setQuantity = (next: number) => {
    const clamped = Math.min(12, Math.max(1, next));
    const scopeQuantity = shared.value;
    if (scopeQuantity) scopeQuantity.value = clamped;
    else localQuantity.value = clamped;
  };

  onConnect((env) => {
    let unsubscribe: (() => void) | undefined;
    const request = new Event('context-request', {
      bubbles: true,
      composed: true,
    }) as ContextRequestEvent;
    request.context = QUOTE_QUANTITY_CONTEXT.key;
    request.contextTarget = env.host;
    request.subscribe = true;
    request.callback = (value, detach) => {
      if (detach) unsubscribe = detach;
      shared.value = value;
    };
    env.host.dispatchEvent(request);
    return () => {
      unsubscribe?.();
      shared.value = undefined;
    };
  });

  return (
    <section
      class='oe-lane card gap-3 rounded-lg border border-border bg-card p-5 ring-0'
      data-lane='element'
    >
      <div class='flex flex-wrap items-center justify-between gap-2'>
        <span
          class='oe-lane-tag badge h-auto rounded-full border-border px-2 py-0.5 font-mono text-[11px] font-normal text-muted-foreground'
          data-variant='outline'
        >
          oe element · light DOM · signals
        </span>
        <span class='badge h-auto rounded-full px-2 py-0.5 text-[11px]' data-variant='secondary'>
          {props.lang === 'zh' ? '左轨：编译的原生元素' : 'Left lane: compiled native element'}
        </span>
      </div>
      <h3 class='text-lg leading-tight font-semibold tracking-[-0.015em]'>
        {props.lang === 'zh' ? '实时配置报价' : 'Live configuration quote'}
      </h3>
      <p class='text-sm leading-relaxed text-muted-foreground'>
        {props.lang === 'zh'
          ? '服务端给出单价，浏览器只接管数量与合计。两轨共享祖先上下文里的同一个 Signal，不再依赖 DOM 事件总线。'
          : 'The server owns the unit price; the browser takes over quantity and total. Both lanes share one Signal from the ancestor context — no DOM event bus.'}
      </p>
      <div class='oe-lane-controls mt-1 flex flex-wrap items-center gap-2'>
        <button
          type='button'
          class='btn size-10 rounded-lg p-0'
          data-variant='outline'
          data-size='icon'
          data-quote-step='-1'
          disabled={quantity.value <= 1}
          aria-label={props.lang === 'zh' ? '减少数量' : 'Decrease quantity'}
          onClick={() => setQuantity(quantity.value - 1)}
        >
          −
        </button>
        <input
          class='oe-range input h-11 min-w-0 flex-1'
          type='range'
          min='1'
          max='12'
          step='1'
          value={quantity.value}
          data-quote-range
          aria-valuetext={
            props.lang === 'zh' ? `${quantity.value} / 12` : `${quantity.value} of 12`
          }
          aria-label={props.lang === 'zh' ? '数量' : 'Quantity'}
          onInput={(event: Event) =>
            setQuantity(Number((event.currentTarget as HTMLInputElement).value))
          }
        />
        <button
          type='button'
          class='btn size-10 rounded-lg p-0'
          data-variant='outline'
          data-size='icon'
          data-quote-step='1'
          disabled={quantity.value >= 12}
          aria-label={props.lang === 'zh' ? '增加数量' : 'Increase quantity'}
          onClick={() => setQuantity(quantity.value + 1)}
        >
          +
        </button>
        <span class='oe-quote-qty ms-auto min-w-10 text-end font-mono text-[13px] text-muted-foreground tabular-nums'>
          × <strong class='text-base text-foreground'>{quantity.value}</strong>
        </span>
      </div>
      <div class='oe-lane-total mt-1 flex items-baseline justify-between gap-4 border-t border-dashed border-border pt-3 text-[13px] text-muted-foreground'>
        <span>
          {props.lang === 'zh' ? `单价 $${props.price} · 合计` : `$${props.price} each · total`}
        </span>
        <output
          class='oe-quote-total text-2xl font-bold tracking-[-0.03em] text-foreground tabular-nums'
          data-quote-total
          aria-live='polite'
        >
          ${total.value}
        </output>
      </div>
      <p class='oe-lane-note text-xs leading-relaxed text-muted-foreground'>
        {props.lang === 'zh'
          ? '没有 VDOM 或桥接运行时：编译器生成的原生 Custom Element 与 signals。'
          : 'No VDOM or bridge runtime: compiled native Custom Element + signals.'}
      </p>
    </section>
  );
}
