/**
 * SSR custom-element registration emission for the server entry (extracted
 * from entry-orchestrator.ts).
 *
 * The entry owns every registration: compiled modules never self-register, so
 * it registers page components, layout modules, page-local static components
 * and islands through the imported registry guard. A generated artifact
 * registers as the host PAIR (class + compiler-emitted producer) atomically;
 * the class path stays byte-identical.
 */

import type { EntryDescriptor, IslandDecl, StaticComponentDecl } from '@openelement/protocol/ssg';
import { isFunctionPage, pageKindOf } from './page-classification.ts';
import { pageRouteTagExpr } from './entry-route-helpers.ts';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';

/** One layout module the entry imports, with its registration facts. */
export interface LayoutModuleEntry {
  importPath: string;
  tagName: string;
  hostExport?: string;
  varName: string;
}

/** One page-local static component the entry imports, with its module var. */
export interface StaticComponentModuleEntry extends StaticComponentDecl {
  varName: string;
}

/** Emit the SSR custom-element registrations (pages, layouts, components, islands). */
export function renderSsrRegistrations(
  lines: string[],
  desc: EntryDescriptor,
  ssrIslands: readonly IslandDecl[],
  generatedHostExports: ReadonlyMap<string, string>,
  layoutModuleList: readonly LayoutModuleEntry[],
  staticComponentModules: readonly StaticComponentModuleEntry[],
): void {
  // --- Register page components in SSR customElements registry ---
  {
    lines.push('// Idempotent customElements.define for SSR (dev + SSG)');
    lines.push('// #952/#1339: the define wrapper, the registration-ownership map, and the');
    lines.push('// fail-closed conflict rule are the imported registry guard');
    lines.push('// (@openelement/router/server-runtime — security.ts); the marker constants it');
    lines.push('// reads are protocol values pinned by registry-marker-drift.test.ts.');
    lines.push('');
    // #952: entry-side registration ownership tracking. Since #960
    // (registration decoupling) a definePage route's page class registration
    // is decoupled from the module's tagName export; since #1276 (B1.3-F1) the
    // registered tag resolves from the compiled Part Program
    // (__resolvePageTag), with the path-derived tag as fallback. Compiled
    // modules never self-register, so the entry owns every registration. The ownership
    // guard still covers dev re-evaluation — overwriting a fresh
    // self-registered class with the entry's page class would recurse when
    // its compiled program emits the same tag. The entry therefore only
    // overwrites registrations it made itself.
    // alpha15 server lane: a server function page is skipped — its default
    // export is the compiled component function, and no element class exists
    // to register.
    for (const route of desc.pageRoutes) {
      // A server function page owns no element class; a generated element page
      // is registered by the island registration below (the registry guard
      // pairs the class and its compiler-emitted host producer atomically).
      // Registering it here again would clear that pair (ADR-0181 A4).
      if (isFunctionPage(route) || pageKindOf(route) === 'generated-element-page') continue;
      const tagNameExpr = pageRouteTagExpr(route.varName, route.tagName);
      lines.push(
        `try { __registerSsrComponent(${tagNameExpr}, ${route.varName}.default); } catch (err) { console.error('[ssg] Failed to register route custom element ${tagNameExpr}:', err); throw err; }`,
      );
    }
    for (const layoutModule of layoutModuleList) {
      // A generated layout registers through the SAME pair channel an island
      // uses: `__registerSsrComponent` alone would register a class with no
      // Part Program, and every render of it would fail PROGRAM_MISSING. The
      // class path stays byte-identical for a class layout.
      const register =
        layoutModule.hostExport === undefined
          ? `__registerSsrComponent(${quoteGeneratedJavaScriptValue(layoutModule.tagName)}, ${layoutModule.varName}.default)`
          : `__registerSsrIsland(${quoteGeneratedJavaScriptValue(layoutModule.tagName)}, ${layoutModule.varName}.default, __layouthost_${layoutModule.tagName.replace(/-/g, '_')})`;
      lines.push(
        `try { ${register}; } catch (err) { console.error('[ssg] Failed to register layout custom element ${quoteGeneratedJavaScriptValue(
          layoutModule.tagName,
        )}:', err); throw err; }`,
      );
    }
    for (const component of staticComponentModules) {
      // A GENERATED page-local component is registered as the host PAIR (P-2):
      // it carries no Part Program, so a class-only registration fails every
      // render with PROGRAM_MISSING. The same channel an island and a generated
      // layout use, with the compiler-returned export name.
      const register =
        component.generatedHostExport === undefined
          ? `__registerSsrComponent(${quoteGeneratedJavaScriptValue(component.tagName)}, ${component.varName}.default)`
          : `__registerSsrIsland(${quoteGeneratedJavaScriptValue(component.tagName)}, ${component.varName}.default, __statichost_${component.varName})`;
      lines.push(
        `try { ${register}; } catch (err) { console.error('[ssg] Failed to register static component <${component.tagName}>:', err); throw err; }`,
      );
    }
    lines.push('');
  }

  // --- Register island components in SSR customElements registry ---
  for (const island of ssrIslands) {
    const varName = `__island_${island.tagName.replace(/-/g, '_')}`;
    lines.push(`import * as ${varName} from ${quoteGeneratedJavaScriptValue(island.modulePath)}`);
    const hostExport = generatedHostExports.get(island.tagName);
    if (hostExport !== undefined) {
      // Static named import of the compiler-owned host export: the bundler
      // resolves/renames it, and a lost export is a BUILD error rather than a
      // silent runtime miss. The name is the descriptor carrier's fact, never a
      // namespace suffix scan.
      const hostVar = `__ssrhost_${island.tagName.replace(/-/g, '_')}`;
      lines.push(
        `import { ${hostExport} as ${hostVar} } from ${quoteGeneratedJavaScriptValue(island.modulePath)}`,
      );
    }
  }
  for (const island of ssrIslands) {
    const varName = `__island_${island.tagName.replace(/-/g, '_')}`;
    const componentVar = `__island_component_${island.tagName.replace(/-/g, '_')}`;
    const componentExport = island.exportName
      ? `?.[${quoteGeneratedJavaScriptValue(island.exportName)}]`
      : '?.default';
    lines.push(`const ${componentVar} = ${varName}${componentExport}`);
    lines.push(`if (${componentVar}) {`);
    const hostExport = generatedHostExports.get(island.tagName);
    if (hostExport === undefined) {
      lines.push(
        `  try { __registerSsrComponent(${quoteGeneratedJavaScriptValue(
          island.tagName,
        )}, ${componentVar}); } catch (err) { console.error('[ssg] Failed to register island custom element <${island.tagName}>:', err); throw err; }`,
      );
    } else {
      const hostVar = `__ssrhost_${island.tagName.replace(/-/g, '_')}`;
      lines.push(
        `  try { __registerSsrIsland(${quoteGeneratedJavaScriptValue(
          island.tagName,
        )}, ${componentVar}, ${hostVar}); } catch (err) { console.error('[ssg] Failed to register island custom element <${island.tagName}>:', err); throw err; }`,
      );
    }
    lines.push(`}`);
  }
  lines.push('');
}
