/**
 * SSR custom-element registration emission for the server entry (extracted
 * from entry-orchestrator.ts).
 *
 * The entry owns every registration: compiled modules never self-register, so
 * it registers page components, layout modules, page-local static components
 * and islands through the imported registry guard. A generated artifact
 * registers its constructor and compiler-emitted host producer atomically.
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

/**
 * The JavaScript-identifier-safe suffix for a name derived from a custom-element tag.
 *
 * Spec-valid custom-element tags may contain `.` (for example `acme.v2-card`),
 * which is not a JavaScript identifier character. Replace everything outside
 * `[A-Za-z0-9_$]` so the `__island_*`, `__ssrhost_*`, and `__layouthost_*`
 * bindings stay valid identifiers. The entry orchestrator and the SSR
 * registration emitter share this one rule so the layout host import alias
 * always matches its registration reference.
 */
export function generatedTagIdentifierSuffix(tagName: string): string {
  return tagName.replace(/[^A-Za-z0-9_$]/g, '_');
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
    lines.push(
      '// (@openelement/router/internal/server-runtime — security.ts); the marker constants it',
    );
    lines.push('// reads are protocol values pinned by registry-marker-drift.test.ts.');
    lines.push('');
    // The build supplies the tag literal. The registry guard owns conflicts on dev reload.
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
      // A layout with an SSR host export needs the same registration pair as an island.
      const register =
        layoutModule.hostExport === undefined
          ? `__registerSsrComponent(${quoteGeneratedJavaScriptValue(layoutModule.tagName)}, ${layoutModule.varName}.default)`
          : `__registerSsrIsland(${quoteGeneratedJavaScriptValue(layoutModule.tagName)}, ${layoutModule.varName}.default, __layouthost_${generatedTagIdentifierSuffix(layoutModule.tagName)})`;
      lines.push(
        `try { ${register}; } catch (err) { console.error('[ssg] Failed to register layout custom element ${quoteGeneratedJavaScriptValue(
          layoutModule.tagName,
        )}:', err); throw err; }`,
      );
    }
    for (const component of staticComponentModules) {
      // Use the compiler-provided export name for a generated page-local component.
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
    const varName = `__island_${generatedTagIdentifierSuffix(island.tagName)}`;
    lines.push(`import * as ${varName} from ${quoteGeneratedJavaScriptValue(island.modulePath)}`);
    const hostExport = generatedHostExports.get(island.tagName);
    if (hostExport !== undefined) {
      // Static named import of the compiler-owned host export: the bundler
      // resolves/renames it, and a lost export is a BUILD error rather than a
      // silent runtime miss. The name is the descriptor carrier's fact, never a
      // namespace suffix scan.
      const hostVar = `__ssrhost_${generatedTagIdentifierSuffix(island.tagName)}`;
      lines.push(
        `import { ${hostExport} as ${hostVar} } from ${quoteGeneratedJavaScriptValue(island.modulePath)}`,
      );
    }
  }
  for (const island of ssrIslands) {
    const varName = `__island_${generatedTagIdentifierSuffix(island.tagName)}`;
    const componentVar = `__island_component_${generatedTagIdentifierSuffix(island.tagName)}`;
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
      const hostVar = `__ssrhost_${generatedTagIdentifierSuffix(island.tagName)}`;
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
