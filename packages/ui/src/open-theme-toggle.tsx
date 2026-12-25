/**
 * @openelement/ui - open-theme-toggle
 *
 * Theme toggle button for dark/light mode: reads and flips the document's
 * `data-theme` (with an initialization priority chain) and persists the
 * choice; icon visibility follows the current theme attribute.
 *
 * Stable component (owner ruling C1, #1468): the component carries the
 * stability promise recorded in the package manifest; the declared `::part`
 * names follow the CUSTOMIZATION.md contract (`::part` names never shrink).
 *
 * Generated authoring. The `theme` property drives the compiled `data-theme`
 * attribute sink on the toggle button; CSS selectors ([data-theme='light'])
 * own icon visibility. The initialization priority chain and the user-toggle
 * trigger stay imperative; the one-time init guard and the propagation echo
 * live in the theme toggle's scoped `theme-toggle` slots (`theme-state.ts`
 * over the shared per-host store, S2-09), and the document write plus the
 * preference read/write are delegated to the theme contract's single owner.
 *
 * @csspart toggle -The button element
 * @csspart icon-sun -The sun SVG icon
 * @csspart icon-moon -The moon SVG icon
 *
 * Usage:
 * ```html
 * <open-theme-toggle theme="light"></open-theme-toggle>
 * ```
 *
 * @status stable
 */
import { onConnect, onDispose, onPropertyChange } from '@openelement/element/lifecycle';
import { defineComponentConfig } from './component-config.ts';
import { log } from './component-recipes.ts';
import { resetHostState } from './host-state.ts';
import { themeState } from './theme-state.ts';
import {
  applyDocumentTheme,
  isSiteTheme,
  persistThemePreference,
  readThemePreference,
  resolveThemePreference,
  type SiteTheme,
} from './theme-contract.ts';
import type { JSX } from '@openelement/element/jsx-runtime';

/**
 * Platform facts for the generated element: shadow root with delegated focus,
 * the authored component stylesheet, and the declared `theme` property.
 */
export const openElement: {
  root: 'shadow';
  delegatesFocus: true;
  styles: string[];
  properties: { theme: { default: string } };
} = /* @__PURE__ */ defineComponentConfig({
  root: 'shadow',
  delegatesFocus: true,
  styles: ['./open-theme-toggle.css'],
  properties: { theme: { default: 'dark' } },
});

/**
 * Theme toggle button for dark/light mode: reads and flips the document's
 * `data-theme` (with an initialization priority chain) and persists the
 * choice; icon visibility follows the current theme attribute.
 */
function OpenThemeToggle(props: { theme: string }): JSX.Element {
  /** System light preference; missing or throwing matchMedia means no light preference. */
  const prefersLight = (): boolean => {
    try {
      if (typeof globalThis.matchMedia !== 'function') return false;
      return globalThis.matchMedia('(prefers-color-scheme: light)').matches === true;
    } catch (error) {
      log.debug('matchMedia unavailable:', error);
      return false;
    }
  };

  const dispatchThemeChange = (host: HTMLElement, theme: SiteTheme): void => {
    try {
      if (typeof globalThis.CustomEvent !== 'undefined') {
        host.dispatchEvent(
          new globalThis.CustomEvent('open:theme-change', {
            detail: { theme },
            bubbles: true,
            composed: true,
          }),
        );
      }
    } catch (error) {
      log.debug('theme event dispatch unavailable:', error);
    }
  };

  /**
   * Apply one resolved theme. The `theme` attribute is the declarative carrier
   * (its property drives the button sink), the `data-theme` attribute is the
   * host presentation sink, the document write is delegated to the contract's
   * single owner, and the event fires only on a real transition.
   */
  const applyTheme = (host: HTMLElement, theme: SiteTheme): void => {
    const last = themeState.read(host, 'lastPropagated', () => undefined);
    if (last === theme) return;
    themeState.write(host, 'lastPropagated', theme);
    // The attribute write re-enters this function through the change channel;
    // the recorded state above makes that re-entry a no-op.
    host.setAttribute('theme', theme);
    host.setAttribute('data-theme', theme);
    applyDocumentTheme(host.ownerDocument.documentElement, theme);
    try {
      const root = host.getRootNode();
      if (root instanceof globalThis.ShadowRoot && root.host) {
        root.host.setAttribute('data-theme', theme);
      }
    } catch (error) {
      log.debug('root theme propagation unavailable:', error);
    }
    dispatchThemeChange(host, theme);
  };

  /**
   * Resolve the live theme even before the first frame: explicit `theme` attribute > the
   * document's live `data-theme` (the owner's value, so multiple instances
   * converge) > the contract's preference rule over the stored preference and
   * the system light preference. The storage read and its normalization are
   * the contract's, not this component's.
   */
  const currentTheme = (host: HTMLElement): SiteTheme => {
    const themeAttr = host.getAttribute('theme');
    if (isSiteTheme(themeAttr)) return themeAttr;
    const docTheme = host.ownerDocument.documentElement?.dataset?.theme;
    if (isSiteTheme(docTheme)) return docTheme;
    return resolveThemePreference(readThemePreference(globalThis), prefersLight());
  };

  const initTheme = (host: HTMLElement): void => {
    if (themeState.read(host, 'initDone', () => false)) return;
    themeState.write(host, 'initDone', true);
    applyTheme(host, currentTheme(host));
  };

  /** Only an explicit user toggle persists the choice (#804). */
  const toggle = (host: HTMLElement): void => {
    const theme: SiteTheme = currentTheme(host) === 'light' ? 'dark' : 'light';
    host.setAttribute('theme', theme);
    // The persistence representation and its blocked-storage policy are the
    // contract's; only the debug trace stays local.
    if (!persistThemePreference(globalThis, theme)) {
      log.debug('theme persistence unavailable');
    }
  };

  onConnect((env) => {
    globalThis.requestAnimationFrame(() => initTheme(env.host));
  });
  onPropertyChange((event) => {
    if (event.name !== 'theme') return;
    // A non-theme attribute value resolves to dark, exactly like the class.
    applyTheme(event.host, event.value === 'light' ? 'light' : 'dark');
  });
  // Element-lifetime teardown releases the hidden per-host slots (S2-09): the
  // propagation echo and the one-time init flag must not survive the instance.
  onDispose((env) => {
    resetHostState(env.host);
  });

  return (
    <button
      type='button'
      class='theme-toggle inline-flex size-[38px] cursor-pointer items-center justify-center rounded-full p-0 text-muted-foreground transition-all duration-150 ease-in-out hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-ring'
      part='toggle'
      data-theme={props.theme}
      aria-label='Toggle theme'
      aria-pressed={props.theme === 'dark' ? 'true' : 'false'}
      onClick={(event: Event) => {
        const target = event.currentTarget as HTMLElement;
        toggle((target.getRootNode() as ShadowRoot).host as HTMLElement);
      }}
    >
      <svg
        class='icon-sun size-4'
        part='icon-sun'
        aria-hidden='true'
        focusable='false'
        viewBox='0 0 16 16'
        fill='none'
        stroke='currentColor'
        stroke-width='1.2'
        stroke-linecap='round'
      >
        <circle cx='8' cy='8' r='3'></circle>
        <line x1='8' y1='1' x2='8' y2='3'></line>
        <line x1='8' y1='13' x2='8' y2='15'></line>
        <line x1='1' y1='8' x2='3' y2='8'></line>
        <line x1='13' y1='8' x2='15' y2='8'></line>
        <line x1='3.05' y1='3.05' x2='4.46' y2='4.46'></line>
        <line x1='11.54' y1='11.54' x2='12.95' y2='12.95'></line>
        <line x1='3.05' y1='12.95' x2='4.46' y2='11.54'></line>
        <line x1='11.54' y1='4.46' x2='12.95' y2='3.05'></line>
      </svg>
      <svg
        class='icon-moon size-4'
        part='icon-moon'
        aria-hidden='true'
        focusable='false'
        viewBox='0 0 16 16'
        fill='none'
        stroke='currentColor'
        stroke-width='1.2'
        stroke-linecap='round'
      >
        <path d='M13.5 9.14A5.5 5.5 0 0 1 6.86 2.5 5.5 5.5 0 1 0 13.5 9.14Z'></path>
      </svg>
    </button>
  );
}

export default OpenThemeToggle;
