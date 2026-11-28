/**
 * The C2 phase harness entry (browser bundle): it exports the compiled app
 * island's composition recipe (mount/claim) and the PACKAGED component entry so
 * the harness can exercise SSR bytes -> claim -> mount -> update in a browser
 * against modules that came from the installed tarball only.
 *
 * `LifetimeScope` is not a package export subpath; the harness imports the
 * installed tarball's internal module by relative path — plumbing owned by the
 * test harness, not by the package ABI (the composed island gets its scope from
 * the element shell in a real app).
 */
import { claimRecipe, insertRecipe, signal } from '@openelement/element/internal/compiled/leaf-runtime';
import { LifetimeScope } from './node_modules/@openelement/element/src/internal/compiled/lifetime-scope.js';
import { __oe_component_Leaf } from '@acme/leaf-kit/leaf';
import { createRootRecipe, Root__ssr } from './island.tsx';

const api = {
  claimRecipe,
  insertRecipe,
  signal,
  LifetimeScope,
  childEntry: __oe_component_Leaf,
  createRootRecipe,
  Root__ssr,
};

(globalThis as unknown as Record<string, unknown>).__oeAbiConsumer = api;
