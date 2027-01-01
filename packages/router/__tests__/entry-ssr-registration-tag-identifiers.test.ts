/**
 * Generated SSR registration identifiers for spec-valid custom-element tags
 * containing characters that are legal in a tag but illegal in a JavaScript
 * identifier (for example `.` in `acme.v2-card`).
 *
 * A dot in the tag must never leak into `__island_*`, `__island_component_*`,
 * `__ssrhost_*`, `__layouthost_*`, or `__statichost_*` bindings, and the
 * layout host import alias must match its registration reference exactly.
 */

import { parseSync } from 'vite';
import { expect, test } from 'vitest';
import type { IslandDecl, StaticComponentDecl } from '@openelement/protocol/ssg';
import type { RouteEntry } from '@openelement/protocol/framework';
import { buildEntryDescriptor, renderEntry } from '../src/vite/internal/ssg/index.ts';
import {
  type GeneratedElementHostCarrier,
  type GeneratedElementHostIdentity,
} from '../src/vite/internal/ssg/generated-element-host-metadata.ts';
import { generatedTagIdentifierSuffix } from '../src/vite/internal/ssg/entry-ssr-registration.ts';

const routes: RouteEntry[] = [
  { path: '/', filePath: 'index.ts', type: 'page', varName: 'pageIndex' },
];

type ScannedIslandMeta = Record<string, Partial<IslandDecl> & GeneratedElementHostCarrier>;

function producer(component: string, ssrHostExport: string): GeneratedElementHostIdentity {
  return { kind: 'producer', component, ssrHostExport };
}

function buildLocalDescriptor(
  tagName: string,
  islandMeta: ScannedIslandMeta,
): ReturnType<typeof buildEntryDescriptor> {
  return buildEntryDescriptor(routes, {
    islandTagNames: [tagName],
    islandFiles: [`${tagName}.tsx`],
    islandMeta,
  });
}

function assertEntrySyntax(code: string): void {
  expect(parseSync('entry.js', code, { lang: 'js' }).errors).toEqual([]);
}

test('generatedTagIdentifierSuffix replaces every non-identifier character', () => {
  expect(generatedTagIdentifierSuffix('profile-card')).toBe('profile_card');
  expect(generatedTagIdentifierSuffix('acme.v2-card')).toBe('acme_v2_card');
  expect(generatedTagIdentifierSuffix('a.b.c-d_e')).toBe('a_b_c_d_e');
});

test('dot-containing island tag emits valid namespace, component, and host identifiers', () => {
  const descriptor = buildLocalDescriptor('acme.v2-card', {
    'acme.v2-card': {
      generatedElementHost: producer('AcmeV2Card', 'AcmeV2Card__ssrHost'),
    },
  });
  const code = renderEntry(descriptor);

  assertEntrySyntax(code);
  expect(code).toContain(
    'import * as __island_acme_v2_card from "/app/components/acme.v2-card.tsx"',
  );
  expect(code).toContain(
    'import { AcmeV2Card__ssrHost as __ssrhost_acme_v2_card } from "/app/components/acme.v2-card.tsx"',
  );
  expect(code).toContain('const __island_component_acme_v2_card = __island_acme_v2_card?.default');
  expect(code).toContain(
    '__registerSsrIsland("acme.v2-card", __island_component_acme_v2_card, __ssrhost_acme_v2_card)',
  );
  for (const invalid of [
    '__island_acme.v2_card',
    '__island_component_acme.v2_card',
    '__ssrhost_acme.v2_card',
  ]) {
    expect(code, invalid).not.toContain(invalid);
  }
});

test('dot-containing class-only island tag emits valid class-registration identifiers', () => {
  const descriptor = buildLocalDescriptor('acme.v2-badge', { 'acme.v2-badge': {} });
  const code = renderEntry(descriptor);

  assertEntrySyntax(code);
  expect(code).toContain(
    'import * as __island_acme_v2_badge from "/app/components/acme.v2-badge.tsx"',
  );
  expect(code).toContain(
    'const __island_component_acme_v2_badge = __island_acme_v2_badge?.default',
  );
  expect(code).toContain(
    '__registerSsrComponent("acme.v2-badge", __island_component_acme_v2_badge)',
  );
  expect(code).not.toContain('__ssrhost_');
  expect(code).not.toContain('__island_acme.v2_badge');
  expect(code).not.toContain('__island_component_acme.v2_badge');
});

test('dot-containing layout tag shares one sanitized __layouthost_ identifier across import and registration', () => {
  const descriptor = buildEntryDescriptor(routes, {
    layout: { tagName: 'acme.v2-layout', import: './app/layout.tsx', props: {} },
    declaredElementTags: new Map([['/app/layout.tsx', 'acme.v2-layout']]),
    declaredElementHostExports: new Map([['/app/layout.tsx', 'AcmeV2Layout__ssrHost']]),
  });
  const code = renderEntry(descriptor);

  assertEntrySyntax(code);
  const hostImport = code.match(
    /import \{ AcmeV2Layout__ssrHost as (__layouthost_[A-Za-z0-9_$]+) \} from "\/app\/layout\.tsx";/,
  );
  expect(hostImport).not.toBeNull();
  expect(hostImport![1]).toBe('__layouthost_acme_v2_layout');
  expect(code).toContain(
    `__registerSsrIsland("acme.v2-layout", __layout_0.default, ${hostImport![1]})`,
  );
  expect(code).not.toContain('__layouthost_acme.v2_layout');
});

test('dot-containing static component tag emits a valid __statichost_ identifier and registration', () => {
  const staticComponents: StaticComponentDecl[] = [
    {
      tagName: 'acme.v2-static',
      modulePath: '/app/components/acme.v2-static.tsx',
      compilerInteractionEvents: [],
      generatedHostExport: 'AcmeV2Static__ssrHost',
    },
  ];
  const descriptor = buildEntryDescriptor(routes, { staticComponents });
  const code = renderEntry(descriptor);

  assertEntrySyntax(code);
  expect(code).toContain(
    'import * as __static_component_0 from "/app/components/acme.v2-static.tsx";',
  );
  expect(code).toContain(
    'import { AcmeV2Static__ssrHost as __statichost___static_component_0 } from "/app/components/acme.v2-static.tsx";',
  );
  expect(code).toContain(
    '__registerSsrIsland("acme.v2-static", __static_component_0.default, __statichost___static_component_0)',
  );
  expect(code).not.toMatch(/__statichost_[A-Za-z0-9_$]*\./);
});
