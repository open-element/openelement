/**
 * open-layer-strip — Lit T0 progressive-enhancement carrier for the homepage
 * layer probe group (roving tabindex, single aria-pressed, #layer= deep link).
 */
import { LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'open-layer-strip',
  root: 'light',
  hydrate: 'load',
  ssr: false,
});

const LAYER_IDS = ['all', 'html', 'dsd', 'hydrate'] as const;

export default class OpenLayerStrip extends LitElement {
  private controller: AbortController | null = null;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override shouldUpdate(): boolean {
    return false;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    const strip = this.closest<HTMLElement>('.home-layers');
    if (!strip) return;
    const buttons = Array.from(strip.querySelectorAll<HTMLButtonElement>('.home-layer'));
    if (buttons.length === 0) return;

    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    const doc = strip.ownerDocument;
    const view = doc.defaultView;

    const selectedLayer = (): string => {
      const params = new URLSearchParams(view?.location.hash.replace(/^#/, '') ?? '');
      const layer = params.get('layer') ?? '';
      return (LAYER_IDS as readonly string[]).includes(layer) && layer !== 'all' ? layer : 'all';
    };

    const buttonFor = (layer: string): HTMLButtonElement | null =>
      buttons.find((button) => button.dataset.layer === layer) ?? null;

    const apply = (active: HTMLButtonElement | null, options: { focus?: boolean } = {}): void => {
      for (const button of buttons) {
        const pressed = button === active;
        button.setAttribute('aria-pressed', pressed ? 'true' : 'false');
        button.tabIndex = pressed ? 0 : -1;
      }
      if (active && options.focus) active.focus();
      if (!view) return;
      const layer = active?.dataset.layer ?? 'all';
      const currentHash = view.location.hash;
      const hasLayerParam = /(?:^#|&)layer=/.test(currentHash);
      const nextHash = layer === 'all' ? (hasLayerParam ? '' : currentHash) : `#layer=${layer}`;
      if (currentHash !== nextHash) {
        view.history.replaceState(
          view.history.state,
          '',
          `${view.location.pathname}${view.location.search}${nextHash}`,
        );
      }
    };

    strip.addEventListener(
      'click',
      (event) => {
        const target = (event.target as Element | null)?.closest('.home-layer');
        if (!(target instanceof HTMLButtonElement) || !strip.contains(target)) return;
        const layer = target.dataset.layer ?? '';
        if (layer === 'all') {
          apply(target);
          return;
        }
        const next = target.getAttribute('aria-pressed') === 'true' ? buttonFor('all') : target;
        apply(next);
      },
      { signal },
    );

    strip.addEventListener(
      'keydown',
      (event) => {
        const current = (event.target as Element | null)?.closest('.home-layer');
        if (!(current instanceof HTMLButtonElement)) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          apply(buttonFor('all'), { focus: true });
          return;
        }
        const index = buttons.indexOf(current);
        if (index < 0) return;
        let next: number;
        switch (event.key) {
          case 'ArrowDown':
          case 'ArrowRight':
            next = (index + 1) % buttons.length;
            break;
          case 'ArrowUp':
          case 'ArrowLeft':
            next = (index - 1 + buttons.length) % buttons.length;
            break;
          case 'Home':
            next = 0;
            break;
          case 'End':
            next = buttons.length - 1;
            break;
          default:
            return;
        }
        event.preventDefault();
        apply(buttons[next] ?? null, { focus: true });
      },
      { signal },
    );

    const syncFromHash = (): void => apply(buttonFor(selectedLayer()));
    view?.addEventListener('hashchange', syncFromHash, { signal });
    syncFromHash();
  }

  override disconnectedCallback(): void {
    this.controller?.abort();
    this.controller = null;
    super.disconnectedCallback();
  }
}
