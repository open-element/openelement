/**
 * The convention-layout plan (`app/layout.tsx` + named layouts).
 *
 * Extracted from `entry-descriptor.ts` so that file keeps its file-size
 * ceiling: this is one cohesive projection (authored layout config -> the
 * descriptor's `LayoutPlan`), not a second layout pipeline.
 */

import type { FrameworkOptions } from '../../framework.ts';
import type { LayoutConfig } from '@openelement/protocol/framework';
import type { LayoutPlan, ResolvedLayout } from '@openelement/protocol/ssg';

export function normalizeLayoutImport(importPath: string): string {
  if (importPath.startsWith('./')) return `/${importPath.slice(2)}`;
  if (importPath.startsWith('../')) return importPath;
  return importPath;
}

function normalizeLayout(config: LayoutConfig | undefined): ResolvedLayout {
  if (config === false || config === undefined || config === 'default') return false;
  return {
    tagName: config.tagName,
    importPath: normalizeLayoutImport(config.import),
    props: config.props ?? {},
  };
}

export function buildLayoutPlan(options: {
  layout?: FrameworkOptions['layout'];
  layouts?: FrameworkOptions['layouts'];
  /**
   * The declared-tag scan's compiler fact, keyed by stable module id. A
   * convention layout that is a GENERATED element is identified by its module's
   * declared tag; this is where its `ssrHostExport` comes from, so the entry can
   * register the generated host PAIR instead of a bare class.
   */
  declaredTags?: ReadonlyMap<string, string>;
  declaredHostExports?: ReadonlyMap<string, string>;
}): LayoutPlan {
  const defaultLayout = normalizeLayout(options.layouts?.default ?? options.layout);
  const layouts: Record<string, ResolvedLayout> = {};
  for (const [name, config] of Object.entries(options.layouts ?? {})) {
    if (name === 'default' || config === undefined) continue;
    layouts[name] = normalizeLayout(config);
  }
  // Attach the compiler fact to every layout that is a generated element. The
  // lookup is by DECLARED TAG (the module's own sidecar identity), never by a
  // path guess: a layout whose module declares no tag keeps the class path.
  const byTag = new Map<string, string>();
  for (const [moduleId, tag] of options.declaredTags ?? []) {
    const hostExport = options.declaredHostExports?.get(moduleId);
    if (hostExport !== undefined) byTag.set(tag, hostExport);
  }
  const withHost = (layout: ResolvedLayout): ResolvedLayout => {
    if (layout === false) return layout;
    const generatedHostExport = byTag.get(layout.tagName);
    return generatedHostExport === undefined ? layout : { ...layout, generatedHostExport };
  };
  const defaultResolved = withHost(defaultLayout);
  const resolvedLayouts: Record<string, ResolvedLayout> = {};
  for (const [name, layout] of Object.entries(layouts)) resolvedLayouts[name] = withHost(layout);
  return { default: defaultResolved, layouts: resolvedLayouts };
}
