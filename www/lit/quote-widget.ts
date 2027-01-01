import { LitContextController } from '@openelement/router/lit/hydrate';
import type { Context, WritableSignal } from '@openelement/element';
import { LitElement, html, unsafeCSS } from 'lit';
import { LIT_QUOTE_CSS } from './quote-widget-css.ts';

/**
 * Same WCCG token as `../components/oe-quote-context.tsx`. It is declared
 * locally with the shared `Symbol.for` key so this Lit-grouped module never
 * imports the Element runtime chunk; protocol identity is the symbol key.
 */
const QUOTE_QUANTITY_CONTEXT: Context<WritableSignal<number> | undefined> = Object.freeze({
  key: Symbol.for('oe.site.quote.quantity'),
  defaultValue: undefined,
});

/**
 * The right lane of "Two Lanes, One DOM" — a plain LitElement rendered on the
 * server through `@openelement/router/lit` (DSD + defer-hydration) and hydrated
 * in place by `@openelement/router/lit/hydrate` when the lane scrolls into view.
 *
 * It shares state with the left lane through the nearest ancestor
 * `<oe-quote-scope>` WCCG context: the thin `LitContextController` adapter
 * subscribes to the provided OpenElement Signal and triggers re-renders. When
 * rendered standalone (or on the server during SSR) it falls back to its own
 * `quantity` property.
 */
export class LitQuoteWidget extends LitElement {
  static override properties = {
    quantity: { type: Number },
    price: { type: Number },
    lang: { type: String },
  };

  declare quantity: number;
  declare price: number;
  declare lang: string;

  static override styles = unsafeCSS(LIT_QUOTE_CSS);

  #quote: LitContextController<WritableSignal<number> | undefined>;

  constructor() {
    super();
    this.quantity = 3;
    this.price = 24;
    this.lang = 'en';
    this.#quote = new LitContextController(this, QUOTE_QUANTITY_CONTEXT, {
      fallback: () => this.quantity,
    });
  }

  private choose(next: number): void {
    const clamped = Math.min(12, Math.max(1, next));
    if (!this.#quote.set(clamped)) this.quantity = clamped;
  }

  override render() {
    const zh = this.lang === 'zh';
    const quantity = this.#quote.value ?? this.quantity;
    return html`
      <section class="lit-card" data-lane="lit">
        <div class="lit-top">
          <span class="lit-badge">Lit Adapter · opt-in</span>
          <span class="lit-tag">@openelement/router/lit</span>
        </div>
        <h3>${zh ? 'Lit 镜像轨' : 'Lit mirror lane'}</h3>
        <p>
          ${
            zh
              ? '同一个上下文 Signal 里的报价状态。服务端用 Lit Adapter 输出 DSD，滚入视口后才水合，控件回到浏览器手里。'
              : 'The same quote state from the ancestor context signal. The server renders DSD through the Lit Adapter; it hydrates only when scrolled into view.'
          }
        </p>
        <div class="lit-actions">
          <button
            type="button"
            data-lit-step="-1"
            ?disabled=${quantity <= 1}
            aria-label=${zh ? '减少数量' : 'Decrease quantity'}
            @click=${() => this.choose(quantity - 1)}
          >
            −
          </button>
          <input
            class="lit-range"
            type="range"
            min="1"
            max="12"
            step="1"
            .value=${String(quantity)}
            value=${String(quantity)}
            data-lit-range
            aria-valuetext=${zh ? `${quantity} / 12` : `${quantity} of 12`}
            aria-label=${zh ? '数量' : 'Quantity'}
            @input=${(event: Event) =>
              this.choose(Number((event.currentTarget as HTMLInputElement).value))}
          />
          <button
            type="button"
            data-lit-step="1"
            ?disabled=${quantity >= 12}
            aria-label=${zh ? '增加数量' : 'Increase quantity'}
            @click=${() => this.choose(quantity + 1)}
          >
            +
          </button>
          <span class="lit-qty">× <strong>${quantity}</strong></span>
        </div>
        <div class="lit-total">
          <span>${zh ? `单价 $${this.price} · 合计` : `$${this.price} each · total`}</span>
          <output data-lit-total>$${quantity * this.price}</output>
        </div>
        <p class="lit-note">
          ${
            zh
              ? '未滚到此处时不会下载 Lit：首屏与文档页 0 字节。'
              : 'Nothing from Lit downloads until this lane is near the viewport: 0 bytes on first paint and docs.'
          }
        </p>
      </section>
    `;
  }
}

if (!customElements.get('oe-lit-quote')) customElements.define('oe-lit-quote', LitQuoteWidget);
