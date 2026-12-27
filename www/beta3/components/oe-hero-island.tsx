import { computed, onConnect, signal } from '@openelement/element';

/**
 * The live left half of the hero: a compiled `oe element` rendered as
 * Declarative Shadow DOM. Its declared shadow stylesheet is deliberately thin
 * structural CSS that reads the SAME `:root` Basecoat tokens as the document;
 * no Tailwind sheet is copied into the shadow tree.
 */
export const openElement = {
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
  properties: {
    price: { default: 24 },
    lang: { default: 'en' },
  },
  styles: ['./oe-hero-island.css'],
};

export default function HeroIsland(props: { price: number; lang: string }) {
  const raw = signal('3');
  const parsed = computed(() => globalThis.Number(raw.value));
  const valid = computed(
    () =>
      raw.value.trim() !== '' &&
      globalThis.Number.isInteger(parsed.value) &&
      parsed.value >= 1 &&
      parsed.value <= 50,
  );
  const total = computed(() => (valid.value ? parsed.value * props.price : 0));
  const displayTotal = computed(() => (valid.value ? '$' + total.value : '—'));

  onConnect(() => {
    // No timers or observers: the signals own every update. Kept as the one
    // lifecycle hook so the island's upgrade is explicit.
  });

  const step = (delta: number) => {
    const base = valid.value ? parsed.value : 1;
    raw.value = globalThis.String(globalThis.Math.min(50, globalThis.Math.max(1, base + delta)));
  };

  return (
    <section class='island' aria-labelledby='hero-island-title'>
      <div class='top'>
        <span class='badge'>
          <span class='dot' aria-hidden='true' />
          {props.lang === 'zh' ? '实时 DSD 岛' : 'Live DSD island'}
        </span>
        <span class='tech'>oe element · signals</span>
      </div>
      <h2 id='hero-island-title'>{props.lang === 'zh' ? '实时席位报价' : 'Live seat quote'}</h2>
      <p class='copy'>
        {props.lang === 'zh'
          ? '服务端先输出完整 HTML 与 DSD，浏览器只在连接时接管信号。输入会即时校验并重算总价。'
          : 'The server ships complete HTML and DSD first; the browser only takes over the signals on connect. Input validates and recalculates immediately.'}
      </p>
      <label class='field' for='hero-seats'>
        <span>{props.lang === 'zh' ? '席位数' : 'Seats'}</span>
        <span class='hint'>{props.lang === 'zh' ? '1–50 的整数' : 'Whole number, 1–50'}</span>
      </label>
      <div class='row'>
        <button
          type='button'
          class='step'
          aria-label={props.lang === 'zh' ? '减少一个席位' : 'Remove one seat'}
          onClick={() => step(-1)}
        >
          −
        </button>
        <input
          id='hero-seats'
          type='number'
          inputmode='numeric'
          min='1'
          max='50'
          step='1'
          value={raw.value}
          aria-invalid={valid.value ? 'false' : 'true'}
          aria-describedby='hero-seats-error'
          onInput={(event: Event) => {
            raw.value = (event.currentTarget as HTMLInputElement).value;
          }}
        />
        <button
          type='button'
          class='step'
          aria-label={props.lang === 'zh' ? '增加一个席位' : 'Add one seat'}
          onClick={() => step(1)}
        >
          +
        </button>
      </div>
      {valid.value ? null : (
        <p class='error' id='hero-seats-error' role='alert'>
          {props.lang === 'zh'
            ? '请输入 1–50 之间的整数。'
            : 'Enter a whole number between 1 and 50.'}
        </p>
      )}
      <div class='total'>
        <span>{props.lang === 'zh' ? '合计（含 $24/席位）' : 'Total at $24 / seat'}</span>
        <output aria-live='polite'>{displayTotal.value}</output>
      </div>
      <footer>
        <span class='pill'>shadow</span>
        <span class='pill'>DSD</span>
        <span>
          {props.lang === 'zh'
            ? '薄内联结构 CSS，读取 :root tokens'
            : 'thin shadow sheet, :root tokens'}
        </span>
      </footer>
    </section>
  );
}
