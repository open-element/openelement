/**
 * Wave-5 byte-identity corpus: the M02 IR builder, the M05 leaf-codegen
 * prototype and the ADR-0186 component-package validator families.
 *
 * Split out of `semantic-ir.byte-identity-testlib.ts` (test-ceiling split). The
 * package fixtures are exported because the capture helpers in the testlib
 * build the green and mismatched documents from them.
 */

import type { CorpusCase } from './semantic-ir.byte-identity-testlib.ts';

// ─── Wave-5 corpus: the M02 IR builder / M05 leaf-codegen prototypes ────────

/** The M02 stateful-list shape: keyed list, component ref, per-entry owner. */
const PROTO_IR_STATEFUL_LIST = `function List(props) {
  return (
    <ul>
      {props.items.map(item => (
        <Row key={item.id} item={item} />
      ))}
    </ul>
  );
}
`;

/** The M02 reusable-JSX shape: one recipe, two insertion sites. */
const PROTO_IR_REUSABLE_JSX = `function App() {
  const c = <Counter />;
  return <>{c}{c}</>;
}
`;

/** The M02 refusal shape: a module with no component is not a component. */
const PROTO_IR_REFUSAL = `const x = 1;
`;

/** The M05 leaf-codegen prototype: attribute channels and dynamic text. */
const PROTO_LEAF_COUNTER = `function Counter(props) {
  const label = props.label;
  return (
    <section class="note" title={label}>
      <p>Count: {props.count}</p>
      <input value={props.name} data-x={10} />
    </section>
  );
}
`;

/** The M05 leaf-codegen condition shape: one admitted `when` branch. */
const PROTO_LEAF_CONDITION = `function Maybe(props) {
  const ok = props.ok;
  return <div>{ok ? <span>on</span> : <em>off</em>}</div>;
}
`;

// ─── Wave-5 corpus: the component-package validator (ADR-0186) ──────────────

const PACKAGE_PHASE_DECLARATIONS = `function Leaf__mount() {}
function __oe_recipeClaim_Leaf() {}
export function Leaf__ssr() {}
`;
const PACKAGE_FROZEN_ENTRY = `export const __oe_component_Leaf = Object.freeze({
  mount: Leaf__mount,
  claim: __oe_recipeClaim_Leaf,
  ssr: Leaf__ssr,
  source: "src/leaf.tsx#Leaf",
});
`;
const PACKAGE_MODULE_TEXT = `${PACKAGE_PHASE_DECLARATIONS}${PACKAGE_FROZEN_ENTRY}`;
export const PACKAGE_MODULE_SPECIFIER = '@acme/leaf-kit/leaf';
export const PACKAGE_NAME = '@acme/leaf-kit';
export const PACKAGE_VERSION = '1.0.0';
export const PACKAGE_RUNTIME_VERSION = '1.0.0-alpha.16';

/** The canonical green manifest the validator must accept. */
export const PACKAGE_GREEN_MANIFEST = {
  schemaVersion: 1,
  abiVersion: 1,
  packageName: PACKAGE_NAME,
  packageVersion: PACKAGE_VERSION,
  runtime: { package: '@openelement/element', version: PACKAGE_RUNTIME_VERSION },
  components: [
    {
      module: PACKAGE_MODULE_SPECIFIER,
      export: 'Leaf',
      entry: '__oe_component_Leaf',
      phases: ['mount', 'claim', 'ssr'],
      source: 'src/leaf.tsx#Leaf',
      styles: ['./styles/leaf.css'],
      classCandidates: ['leaf'],
    },
  ],
} as const;

/** The same document with a declared entry the module does not export. */
export const PACKAGE_BAD_MANIFEST = {
  ...PACKAGE_GREEN_MANIFEST,
  components: [{ ...PACKAGE_GREEN_MANIFEST.components[0], entry: '__oe_component_Missing' }],
} as const;

/** The prototype and package-validator cases, in corpus order. */
export const PROTOTYPE_CORPUS: readonly CorpusCase[] = [
  {
    name: 'proto-ir-stateful-list',
    lane: 'prototype-ir',
    file: '/proj/src/example-list.tsx',
    source: PROTO_IR_STATEFUL_LIST,
  },
  {
    name: 'proto-ir-reusable-jsx',
    lane: 'prototype-ir',
    file: '/proj/src/example-recipe.tsx',
    source: PROTO_IR_REUSABLE_JSX,
  },
  {
    name: 'proto-ir-refusal',
    lane: 'prototype-ir',
    file: '/proj/src/example-refusal.tsx',
    source: PROTO_IR_REFUSAL,
  },
  {
    name: 'proto-leaf-attribute-channels',
    lane: 'prototype-leaf',
    file: '/proj/src/leaf-prototype.tsx',
    source: PROTO_LEAF_COUNTER,
  },
  {
    name: 'proto-leaf-condition',
    lane: 'prototype-leaf',
    file: '/proj/src/leaf-prototype-condition.tsx',
    source: PROTO_LEAF_CONDITION,
  },
  {
    name: 'component-package-green',
    lane: 'component-package',
    file: '/proj/app/packages/leaf-kit.ts',
    source: PACKAGE_MODULE_TEXT,
  },
  {
    name: 'component-package-row-mismatch',
    lane: 'component-package',
    file: '/proj/app/packages/leaf-kit-bad.ts',
    source: PACKAGE_MODULE_TEXT,
  },
];
