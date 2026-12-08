/**
 * @openelement/ui - the theme toggle's scoped per-host slots.
 *
 * Compiled component modules carry no top-level runtime statements (OEC9008),
 * so the scope object lives here in a plain module — exactly like the shared
 * logger in `component-recipes.ts`. The schema is typed once, so a slot typo is
 * a compile error, and the slots are namespace-prefixed in the ONE per-host
 * store (`host-state.ts`, S2-09).
 */
import type { SiteTheme } from './theme-contract.ts';
import { createHostStateScope, type HostStateScope } from './host-state.ts';

/** The theme toggle's slots: the propagation echo and the one-time init flag. */
type ThemeToggleState = {
  lastPropagated: SiteTheme | undefined;
  initDone: boolean;
};

/** The theme toggle's typed, namespaced face over the per-host store. */
export const themeState: HostStateScope<ThemeToggleState> =
  createHostStateScope<ThemeToggleState>('theme-toggle');
