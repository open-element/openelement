import { LitContextController } from '@openelement/router/lit/hydrate';
import type { Context, WritableSignal } from '@openelement/element';
import { LitElement, css, html } from 'lit';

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

  static override styles = css`
    :host {
      display: block;
      color: var(--foreground, #191b24);
      font-family: var(--font-sans, system-ui, sans-serif);
    }
    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }
    .lit-card {
      border: 1px solid var(--border, #e1e4ed);
      border-radius: var(--radius, 0.5rem);
      background: var(--card, #fff);
      color: var(--card-foreground, #191b24);
      padding: 1.15rem;
      font-size: 0.9rem;
    }
    .lit-top {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
    }
    .lit-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
      border: 1px solid var(--border, #e1e4ed);
      border-radius: 999px;
      padding: 0.2rem 0.55rem;
      color: var(--muted-foreground, #585e70);
      font-size: 0.68rem;
      font-weight: 600;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .lit-tag {
      color: var(--muted-foreground, #585e70);
      font-family: var(--font-mono, ui-monospace, monospace);
      font-size: 0.7rem;
    }
    h3 {
      margin: 0.9rem 0 0.35rem;
      font-size: 1.125rem;
      font-weight: 640;
      letter-spacing: -0.01em;
    }
    p {
      margin: 0;
      color: var(--muted-foreground, #585e70);
      font-size: 0.85rem;
      line-height: 1.65;
    }
    .lit-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem;
      margin-top: 0.95rem;
    }
    :host(:not(:defined)) .lit-actions,
    :host([defer-hydration]) .lit-actions {
      display: none;
    }
    button {
      width: 2.3rem;
      height: 2.3rem;
      flex: none;
      border: 1px solid var(--border, #e1e4ed);
      border-radius: calc(var(--radius, 0.75rem) - 2px);
      background: var(--secondary, #f3f4f8);
      color: var(--secondary-foreground, #191b24);
      font: inherit;
      font-size: 1.05rem;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover {
      background: var(--muted, #f3f4f8);
    }
    button:focus-visible {
      outline: 2px solid var(--ring, #3845cf);
      outline-offset: 2px;
    }
    .lit-range {
      flex: 1;
      min-width: 0;
      height: 2.75rem;
      accent-color: var(--foreground, #151515);
      cursor: pointer;
    }
    .lit-qty {
      margin-inline-start: auto;
      min-width: 2.5rem;
      text-align: end;
      font-family: var(--font-mono, ui-monospace, monospace);
      font-size: 0.8125rem;
      color: var(--muted-foreground, #585e70);
      font-variant-numeric: tabular-nums;
    }
    .lit-qty strong {
      font-size: 1rem;
      color: var(--foreground, #191b24);
      font-weight: 640;
    }
    .lit-total {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 1rem;
      margin-top: 1rem;
      padding-top: 0.8rem;
      border-top: 1px dashed var(--border, #e1e4ed);
    }
    .lit-total span {
      color: var(--muted-foreground, #585e70);
      font-size: 0.78rem;
    }
    output {
      font-size: 1.5rem;
      font-weight: 680;
      letter-spacing: -0.03em;
      font-variant-numeric: tabular-nums;
    }
    .lit-note {
      margin-top: 0.85rem;
      font-size: 0.74rem;
    }
  `;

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
            aria-label=${zh ? '数量' : 'Quantity'}
            @input=${(event: Event) =>
              this.choose(Number((event.currentTarget as HTMLInputElement).value))}
          />
          <button
            type="button"
            data-lit-step="1"
            aria-label=${zh ? '增加数量' : 'Increase quantity'}
            @click=${() => this.choose(quantity + 1)}
          >
            +
          </button>
          <span class="lit-qty">× <strong>${quantity}</strong></span>
        </div>
        <div class="lit-total">
          <span>${zh ? `单价 $${this.price} · 合计` : `$${this.price} each · total`}</span>
          <output data-lit-total aria-live="polite">$${quantity * this.price}</output>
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
