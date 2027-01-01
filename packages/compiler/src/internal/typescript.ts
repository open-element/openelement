/**
 * The TypeScript compiler API, owned by the Compiler package.
 *
 * The Compiler installs the one TypeScript compiler API dependency (packed as
 * `npm:@typescript/typescript6`, because `typescript@7` no longer ships the
 * JavaScript API). Router's Native `/vite` scanners parse sidecars, routes and
 * page modules with the same API, so they import it from here instead of
 * declaring a second `typescript` dependency. Route Mode, the explicit HTTP
 * entry and the server runtime never load this module, so a Router install
 * without the Native peers carries no TypeScript compiler.
 *
 * B4-12/ADR-0207: in the packed Element tarball `typescript` is an optional
 * peer. The packed `_compiler/internal/typescript.js` entry is replaced by the
 * lazy `optional-typescript` adapter so importing it without the peer fails
 * closed at the first build operation with an actionable install message;
 * pure runtime imports of `@openelement/element` never reach it.
 *
 * Internal: this entry follows the framework version line and is not an
 * author API. Retire it when Router's Native scanners consume Compiler
 * analysis results instead of raw syntax trees.
 */
import ts from 'typescript';

export default ts;
