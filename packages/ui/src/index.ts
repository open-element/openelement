/**
 * Author functions are named exports at the package root and default
 * exports on their component subpaths.
 *
 * ```ts
 * import OpenButton from '@openelement/ui/open-button';
 * ```
 *
 * The generated island entry handles registration. Plain HTML consumers
 * can register the packed module's named OpenButtonElement constructor.
 *
 * @module @openelement/ui
 */

export { default as OpenButton } from './open-button.tsx';
export { default as OpenInput } from './open-input.tsx';
export { default as OpenCodeBlock } from './open-code-block.tsx';
export { default as OpenThemeToggle } from './open-theme-toggle.tsx';
export { default as OpenDialog } from './open-dialog.tsx';
export { default as OpenDropdown } from './open-dropdown.tsx';

// Package manifest (WC Package Protocol)
// Consumers (the router build) read manifest.declarations to derive island metadata.
export { manifest } from './manifest.ts';
