import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/compiler.ts';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const file = 'app/islands/component-binding.tsx';
const sidecar = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
`;

/** The host resolver the cross-module rows pass (ADR-0185 D-1). */
const childModule = (specifier: string) =>
  specifier === './child.tsx' ? { moduleId: 'app/islands/child.tsx', components: ['Child'] } : null;

test.each([
  {
    case: 'dynamic component aliases',
    component: `function A(props) { return <i>{props.label}</i>; }
function B(props) { return <b>{props.label}</b>; }
export default function Root() {
  const Chosen = Math.random() > 0.5 ? A : B;
  return <Chosen label="test" />;
}`,
    code: 'OEIR_LEAF_UNKNOWN_COMPONENT',
    line: 7,
  },
  {
    // ADR-0185: the refusal is now the NO-HOST-FACT verdict. A build that does
    // not resolve component modules keeps the pre-slice behavior exactly; the
    // admitted row below covers the host that supplies the fact.
    case: 'cross-module component recipes without a host resolver',
    component: `import { Child } from './child.tsx';
export default function Root() { return <Child label="test" />; }`,
    code: 'OEIR_LEAF_UNKNOWN_COMPONENT',
    line: 4,
  },
  {
    // A resolver that does not answer the authored specifier is a coded refusal,
    // not the legacy unknown-component verdict: the author's fix is different
    // (mark/compile the child module), so the code names it.
    case: 'cross-module component recipes the host does not resolve',
    component: `import { Child } from './child.tsx';
export default function Root() { return <Child label="test" />; }`,
    code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_UNRESOLVED,
    line: 4,
    componentModules: () => null,
  },
  {
    // An imported tag whose export the child module did not admit is refused at
    // the authored tag, never left to a bundler missing-export.
    case: 'cross-module recipes naming a non-admitted export',
    component: `import { Child } from './child.tsx';
export default function Root() { return <Child label="test" />; }`,
    code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_EXPORT_REFUSED,
    line: 4,
    componentModules: (specifier: string) =>
      specifier === './child.tsx'
        ? { moduleId: 'app/islands/child.tsx', components: ['Other'] }
        : null,
  },
  {
    case: 'runtime values shadowing declared components',
    component: `function Child(props) { return <i>{props.label}</i>; }
export default function Root() {
  const Child = Math.random() > 0.5 ? 'i' : 'b';
  return <Child label="test" />;
}`,
    code: 'OEC9042',
    line: 6,
  },
  {
    case: 'qualified tags that could be mistaken for a local component',
    component: `function Child(props) { return <i>{props.label}</i>; }
export default function Root() { return <Child.Other label="test" />; }`,
    code: 'OEC9042',
    line: 4,
  },
])(
  'the generated-element lane refuses $case at the authored tag',
  ({ component, code, line, componentModules }) => {
    expect(() =>
      componentModules === undefined
        ? compileGeneratedElementIfAdmitted(sidecar + component, file, {
            site: { tag: 'component-binding' },
          })
        : compileGeneratedElementCrossModuleIfAdmitted(sidecar + component, file, {
            site: { tag: 'component-binding' },
            componentModules,
          }),
    ).toThrow(
      expect.objectContaining({
        diagnostics: expect.arrayContaining([expect.objectContaining({ code, file, line })]),
      }),
    );
  },
);

test('the generated-element lane admits an imported function component with the host module fact', () => {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(
    `${sidecar}import { Child } from './child.tsx';
export default function Root() { return <div class="root"><Child label="test" /></div>; }`,
    file,
    {
      site: { tag: 'component-binding' },
      componentModules: childModule,
    },
  );
  expect(compiled).not.toBeNull();
  // The island still owns the element: the site fact produced the descriptor and
  // the tag, and the child contributes one static import plus the phase calls.
  expect(compiled!.tag).toBe('component-binding');
  expect(compiled!.component).toBe('Root');
  expect(compiled!.code).toContain(
    'import { __oe_component_Child as __oe_extComponent0 } from "./child.tsx";',
  );
  expect(compiled!.code).toMatch(/__oe_extComponent0\.mount\(/);
  expect(compiled!.code).toMatch(/__oe_extComponent0\.claim\(/);
  expect(compiled!.code).toMatch(/__oe_extComponent0\.ssr\(/);
  expect(compiled!.code).not.toContain('OEIR_LEAF_UNKNOWN_COMPONENT');
});

// ─── A18-04 I3: host-declared package sheets on a client-only shadow island ──

const PACKAGE_SHEET = '../../node_modules/@acme/kit/styles/leaf.css';

function compileWithSiteStyles(
  sidecar: string,
  site: { tag: string; root: 'light' | 'shadow'; styles?: readonly string[] },
): string {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(
    `${sidecar}import { Child } from './child.tsx';
export default function Root() { return <div class="root"><Child label="test" /></div>; }`,
    file,
    {
      site,
      componentModules: childModule,
    },
  );
  expect(compiled).not.toBeNull();
  return compiled!.code;
}

test('a client-only shadow island consumes host-declared package sheets as imports', () => {
  const code = compileWithSiteStyles(
    `import { defineIslandConfig } from '@openelement/router';\nexport const openElement = defineIslandConfig({ root: 'shadow', ssr: false });\n`,
    { tag: 'component-binding', root: 'shadow', styles: [PACKAGE_SHEET] },
  );
  // The declared sheet is a real module-graph import whose adapter the shell
  // adopts into the shadow root it creates (the shipped client-only path).
  expect(code).toContain(`import __oeStyle0 from ${JSON.stringify(PACKAGE_SHEET)};`);
  expect(code).toContain('styles: [__oeStyle0]');
});

test('every island shape with an existing sheet carrier ignores the site styles fact', () => {
  // A client-only LIGHT island delivers through the document link; a
  // server-rendered SHADOW island through its DSD marked link. Emitting the
  // import there would be a second delivery of one resource.
  const light = compileWithSiteStyles(
    `import { defineIslandConfig } from '@openelement/router';\nexport const openElement = defineIslandConfig({ ssr: false });\n`,
    {
      tag: 'component-binding',
      root: 'light',
      styles: [PACKAGE_SHEET],
    },
  );
  expect(light).not.toContain(PACKAGE_SHEET);
  const shadow = compileWithSiteStyles(
    `import { defineIslandConfig } from '@openelement/router';\nexport const openElement = defineIslandConfig({ root: 'shadow' });\n`,
    {
      tag: 'component-binding',
      root: 'shadow',
      styles: [PACKAGE_SHEET],
    },
  );
  expect(shadow).not.toContain(PACKAGE_SHEET);
});
