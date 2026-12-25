/**
 * PostCSS and its value parser, owned by the Compiler package.
 *
 * Router's Native `/vite` style plugins (light-root `@scope` selector
 * projection, critical inline CSS minification, and UnoCSS theme `@import`
 * inlining) parse CSS with `postcss` and `postcss-value-parser`. Route Mode,
 * the explicit HTTP entry and the server runtime never load these modules, so
 * the Compiler owns the build-time parser dependencies and exposes them here;
 * a Router install without the Native peers carries neither package.
 *
 * Internal: this entry follows the framework version line and is not an
 * author API. Retire it when Router's Native style passes no longer parse CSS
 * directly or move out of `@openelement/router`.
 */
import postcss from 'postcss';
import parseValue from 'postcss-value-parser';

export type PostcssRoot = postcss.Root;
export { parseValue, postcss };
