/**
 * Keep this subpath for older generated client entries that call
 * `themeManager.registerStyles()`. Current entries no longer register global
 * stylesheets. Authors declare stylesheets through the component's `styles` option.
 *
 * This internal entry carries no stability promise (ADR-0177).
 */
export { themeManager } from '../open-element-styles.ts';
