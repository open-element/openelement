/** Private Vite entries. Only dev SSR reads the live descriptor. */
import type { Plugin } from 'vite';
import { CHUNK_SIZE_WARNING_LIMIT_KB } from './internal/paths.ts';
import { renderEntry } from './internal/ssg/entry-orchestrator.ts';
import { generateCustomElementsPolyfill } from './internal/ssg/ssr-polyfills.ts';
import { generateEntry } from './plugin-entry.ts';
import type { OpenPluginState } from './plugin-config.ts';

export const VIRTUAL_ENTRY_ID = 'virtual:open-dev-ssr-entry';
export const RESOLVED_ENTRY_ID: string = '\0' + VIRTUAL_ENTRY_ID;
export const VIRTUAL_BUILD_TRIGGER_ID = 'virtual:open-build-trigger';
export const RESOLVED_BUILD_TRIGGER_ID: string = '\0' + VIRTUAL_BUILD_TRIGGER_ID;
// Dev SSR polyfill: route modules call customElements.define()
// at module top level, so the dev SSR entry imports the polyfill as its
// first module — ESM evaluates it before every other import. The build
// path ships the same stub as the Rollup banner (build-ssg.ts).
const VIRTUAL_POLYFILL_ID = 'virtual:open-ssr-polyfill';
const RESOLVED_POLYFILL_ID = '\0' + VIRTUAL_POLYFILL_ID;

/** Create the `open:virtual-entry` plugin over the shared plugin state. */
export function createVirtualEntryPlugin(state: OpenPluginState): Plugin {
  return {
    name: 'open:virtual-entry',
    apply: 'serve',

    resolveId(id) {
      if (id === VIRTUAL_ENTRY_ID) return RESOLVED_ENTRY_ID;
      if (id === VIRTUAL_POLYFILL_ID) return RESOLVED_POLYFILL_ID;
    },

    load(id) {
      if (id === RESOLVED_POLYFILL_ID) {
        return generateCustomElementsPolyfill();
      }
      if (id === RESOLVED_ENTRY_ID) {
        // Reuse the descriptor built in buildStart(): the emitted entry code
        // and ctx.phase1.ssrAdmissionPlan must come from one instantiation.
        // The descriptor does not depend on late-settled plugin data, so
        // regeneration is only a fallback for the pre-buildStart placeholder.
        const entryCode = state.entryDescriptor
          ? renderEntry(state.entryDescriptor)
          : generateEntry(
              state,
              state.ctx.phase1.cachedRoutes || [],
              state.ctx.phase1.islandTagNames,
              state.ctx.phase1.packageManifests,
              state.ctx.phase1.islandFiles,
            );
        return `import '${VIRTUAL_POLYFILL_ID}';\n` + entryCode;
      }
    },
  };
}

/** Phase 1 needs an input even when the application supplies no browser entry. */
export function createBuildTriggerPlugin(): Plugin {
  return {
    name: 'open:build-trigger',
    apply: 'build',
    enforce: 'pre',
    // Vite's dev optimizer also reads build inputs. Register this private
    // input only in the command that installs its resolver.
    config() {
      return {
        build: {
          chunkSizeWarningLimit: CHUNK_SIZE_WARNING_LIMIT_KB,
          rollupOptions: { input: [VIRTUAL_BUILD_TRIGGER_ID] },
        },
      };
    },
    resolveId(id) {
      if (id === VIRTUAL_BUILD_TRIGGER_ID) return RESOLVED_BUILD_TRIGGER_ID;
    },
    load(id) {
      if (id === RESOLVED_BUILD_TRIGGER_ID) return 'export default null;';
    },
    generateBundle: {
      // Remove the private scheduling entry before Vite writes its manifest
      // or copies the bundle to disk. The Phase 3 SSR build has its own entry.
      order: 'pre',
      handler(_options, bundle) {
        const chunks = Object.values(bundle).filter((output) => output.type === 'chunk');
        for (const chunk of chunks) {
          if (
            !chunk.isEntry ||
            chunk.facadeModuleId !== RESOLVED_BUILD_TRIGGER_ID ||
            chunk.moduleIds.length !== 1 ||
            chunk.moduleIds[0] !== RESOLVED_BUILD_TRIGGER_ID ||
            chunk.code.trim() !== ''
          )
            continue;

          const referenced = chunks.some(
            (other) =>
              other !== chunk &&
              (other.imports.includes(chunk.fileName) ||
                other.dynamicImports.includes(chunk.fileName)),
          );
          if (referenced) continue;

          delete bundle[chunk.fileName];
          const map = chunk.sourcemapFileName;
          if (map && bundle[map]?.type === 'asset') delete bundle[map];
        }
      },
    },
  };
}
