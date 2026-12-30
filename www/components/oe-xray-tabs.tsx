import { onConnect } from '@openelement/element';

/**
 * Light DOM `oe element` driving the Basecoat tabs around the unified 4-tab
 * inspector (`source`, `ssr`, `dsd`, `js`).
 *
 * The element is a shadow-root DSD shell whose only content is `<slot>`: the
 * authored light-DOM children (Basecoat `.tabs` scaffold, panels, snapshot)
 * are projected natively, so document CSS styles them and the light-root
 * projection path is never needed. Without JavaScript the document CSS shows
 * the static "No-JS Snapshot" block instead of the tabs; once the element is
 * defined its `onConnect` wires tab selection, keyboard support and the
 * No-JS Snapshot switch. Basecoat's JavaScript is never loaded.
 */
export const openElement = {
  root: 'shadow',
  hydrate: 'load',
  styles: ['./oe-xray-tabs.css'],
};

export default function XrayTabs() {
  onConnect((env) => {
    const host = env.host as HTMLElement & { dataset: DOMStringMap };
    if (host.dataset.xrayWired === 'true') return;
    host.dataset.xrayWired = 'true';

    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-xray-tab]'));
    const panels = Array.from(host.querySelectorAll<HTMLElement>('[data-xray-panel]'));
    const toggle = host.querySelector<HTMLButtonElement>('[data-xray-toggle]');
    if (tabs.length === 0) return;

    const select = (index: number, focus = false) => {
      for (const [position, tab] of tabs.entries()) {
        const active = position === index;
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.tabIndex = active ? 0 : -1;
        if (active && focus) tab.focus();
      }
      for (const panel of panels) {
        const active = panel.dataset.xrayPanel === tabs[index]!.dataset.xrayTab;
        if (active) panel.removeAttribute('hidden');
        else panel.setAttribute('hidden', '');
      }
    };

    for (const [index, tab] of tabs.entries()) {
      tab.addEventListener('click', () => select(index));
      tab.addEventListener('keydown', (event) => {
        const next =
          event.key === 'ArrowRight'
            ? (index + 1) % tabs.length
            : event.key === 'ArrowLeft'
              ? (index - 1 + tabs.length) % tabs.length
              : event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? tabs.length - 1
                  : null;
        if (next === null) return;
        event.preventDefault();
        select(next, true);
      });
    }

    if (toggle) {
      toggle.addEventListener('click', () => {
        const next = host.getAttribute('data-snapshot') !== 'true';
        if (next) host.setAttribute('data-snapshot', 'true');
        else host.removeAttribute('data-snapshot');
        toggle.setAttribute('aria-pressed', next ? 'true' : 'false');
      });
    }

    const initial = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    select(initial >= 0 ? initial : 0);
  });

  return <slot></slot>;
}
