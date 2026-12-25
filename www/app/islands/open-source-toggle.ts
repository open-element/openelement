/**
 * open-source-toggle — Lit T0 disclosure and horizontal-overflow cue for the
 * homepage component source panel.
 */
import { html, LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'open-source-toggle',
  root: 'light',
  hydrate: 'visible',
  ssr: false,
});

export default class OpenSourceToggle extends LitElement {
  static override properties = {
    target: { type: String },
    label: { type: String },
    hideLabel: { type: String, attribute: 'hide-label' },
    expanded: { state: true },
  };

  declare target: string;
  declare label: string;
  declare hideLabel: string;
  declare private expanded: boolean;

  private observer: ResizeObserver | null = null;
  private pre: HTMLElement | null = null;
  private panel: HTMLElement | null = null;
  private bindTimer: ReturnType<typeof globalThis.setTimeout> | undefined;

  constructor() {
    super();
    this.target = '';
    this.label = 'View source';
    this.hideLabel = 'Hide source';
    this.expanded = false;
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.bindTimer = globalThis.setTimeout(() => this.bindOverflowCue(), 0);
  }

  override disconnectedCallback(): void {
    if (this.bindTimer !== undefined) {
      globalThis.clearTimeout(this.bindTimer);
      this.bindTimer = undefined;
    }
    this.observer?.disconnect();
    this.observer = null;
    this.pre?.removeEventListener('scroll', this.syncOverflow);
    this.pre = null;
    this.panel = null;
    super.disconnectedCallback();
  }

  private syncOverflow = (): void => {
    if (!this.panel || !this.pre) return;
    const overflow = this.pre.scrollWidth > this.pre.clientWidth + 1;
    if (!overflow) {
      this.panel.removeAttribute('data-source-overflow');
      this.panel.removeAttribute('data-source-end');
      return;
    }
    this.panel.setAttribute('data-source-overflow', '');
    const atEnd = this.pre.scrollLeft + this.pre.clientWidth >= this.pre.scrollWidth - 1;
    this.panel.toggleAttribute('data-source-end', atEnd);
  };

  private bindOverflowCue(): void {
    const doc = this.ownerDocument ?? globalThis.document;
    this.panel = this.target ? doc.getElementById(this.target) : null;
    this.pre = this.panel?.querySelector('pre') ?? null;
    if (!this.panel || !this.pre) return;
    this.pre.addEventListener('scroll', this.syncOverflow, { passive: true });
    this.observer = new ResizeObserver(this.syncOverflow);
    this.observer.observe(this.pre);
    this.syncOverflow();
    doc.fonts?.ready.then(this.syncOverflow, () => {});
  }

  private onToggle = (): void => {
    const doc = this.ownerDocument ?? globalThis.document;
    const panel = this.target ? doc.getElementById(this.target) : null;
    this.expanded = !this.expanded;
    if (this.expanded) panel?.setAttribute('data-source-expanded', 'true');
    else panel?.removeAttribute('data-source-expanded');
  };

  protected override render() {
    return html`<button
      type="button"
      class="home-source-toggle"
      aria-expanded=${this.expanded ? 'true' : 'false'}
      aria-controls=${this.target}
      @click=${this.onToggle}
    >
      ${this.expanded ? this.hideLabel : this.label}
    </button>`;
  }
}
