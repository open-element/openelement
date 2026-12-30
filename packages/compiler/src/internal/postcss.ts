/**
 * PostCSS, owned by the Compiler package.
 *
 * Router's Native `/vite` style plugins (light-root `@scope` selector
 * projection and critical inline CSS minification) parse CSS with `postcss`.
 * Route Mode, the explicit HTTP entry and the server runtime never load these
 * modules, so the Compiler owns the build-time parser dependency and exposes
 * it here; a Router install without the Native peers carries no PostCSS.
 *
 * Internal: this entry follows the framework version line and is not an
 * author API. Retire it when Router's Native style passes no longer parse CSS
 * directly or move out of `@openelement/router`.
 */
import postcss from 'postcss';

/** The PostCSS root node type re-exported for style passes. */
export type PostcssRoot = postcss.Root;
export { postcss };
