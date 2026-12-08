/**
 * App-level constants projected from the ONE release roster
 * (`tools/lib/release-roster.ts`), which derives from the tracked
 * `docs/release/release-state.json`. Consumers keep importing this module;
 * the list itself has exactly one owner.
 */
export {
  PACKAGE_COUNT,
  PACKAGE_VERSION,
  PUBLISHED_PACKAGE_NAMES,
  RETAINED_PACKAGE_NAMES,
} from '../lib/release-roster.ts';
