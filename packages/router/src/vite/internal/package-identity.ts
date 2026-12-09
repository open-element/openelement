/**
 * Package identity by the nearest `package.json` — the Router's façade over the
 * ONE package.json ancestry walker (DUP-09).
 *
 * The implementation moved to the Compiler package
 * (`@openelement/compiler/package-identity`, `packages/compiler/src/package-identity.ts`)
 * because the Compiler is the Router's dependency and cannot import the Router:
 * one module now serves the Compiler's producer build AND every Router consumer
 * (derived package admission, package-component anchoring, element runtime chunk
 * selection, style-plan anchoring, browser-entry-graph identity and the dev
 * runtime pre-bundle installed-copy decision). Keeping the source of truth on
 * the lower layer is what lets the seam have exactly ONE owner.
 *
 * This module keeps the Router's public names and the per-build memo contract:
 * {@linkcode owningPackageRoot} forwards the caller's `cache` unchanged, so the
 * memo still covers one build, still answers the POSIX spelling, and still fills
 * every walked directory of a path segment from one probe. It contains NO walk
 * of its own — every function below is the shared implementation re-exported,
 * and `packages/router/__tests__/package-identity-walk.test.ts` pins both the
 * rule table and the delegation (identity of the re-exported functions) so a
 * private Router copy cannot silently return.
 *
 * The rule, the depth bound, the separator normalization and the missing /
 * malformed-manifest behavior are stated once in the shared module; see its
 * doc comment. The seam is registered in `docs/architecture/seams.md`.
 */

export {
  PACKAGE_ANCESTRY_DEPTH_LIMIT,
  installedPackageManifest,
  installedPackageRoot,
  nearestPackageRoot,
  owningPackageName,
  owningPackageRoot,
  packageNameAt,
  readPackageManifestAt,
  type PackageManifest,
} from '@openelement/compiler/package-identity';
