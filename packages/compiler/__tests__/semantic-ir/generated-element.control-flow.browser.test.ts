import { describe, expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { describeChildConditionalScalars } from './generated-element.child-conditional-scalar-cases.ts';
import {
  bundleTestIsland,
  useGeneratedElementBrowser,
} from './testlib/generated-element-browser.ts';
import {
  proveLabelScenario,
  type LabelScenario,
  type Probe,
} from './testlib/generated-element-label-scenario.ts';

interface ControlFlowScenario extends LabelScenario {
  name: string;
  body: string;
}

const SCENARIOS: ControlFlowScenario[] = [
  {
    name: 'switchreturn selects its case or the continuation fallback',
    body: 'switch(props.label){case "x":return <span>x</span>}return <button>{props.label}</button>',
    labels: ['x', 'other', 'next', 'x'],
    views: [
      ['span', 'x'],
      ['button', 'other'],
      ['button', 'next'],
      ['span', 'x'],
    ],
  },
  {
    name: 'helper formats returned JSX',
    body: 'function format(value:string){return value.toUpperCase()} return <button>{format(props.label)}</button>',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'ALPHA'],
      ['button', 'BETA'],
      ['button', ''],
    ],
  },
  {
    name: 'switch selects a terminal default without a trailing return',
    body: 'switch(props.label){case "x":return <span>x</span>;default:return <button>{props.label}</button>}',
    labels: ['other', 'x', '', 'other'],
    views: [
      ['button', 'other'],
      ['span', 'x'],
      ['button', ''],
      ['button', 'other'],
    ],
  },
  {
    name: 'a helper declaration after the return is hoisted',
    body: 'return <button>{format(props.label)}</button>; function format(value:string){return value.toUpperCase()}',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'ALPHA'],
      ['button', 'BETA'],
      ['button', ''],
    ],
  },
  {
    name: 'setup calls a later helper once and retains the resulting snapshot on updates',
    body: 'const snapshot = format(props.label); function format(value:string){return value.toUpperCase()} return <button>{snapshot}:{props.label}</button>',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'ALPHA:alpha'],
      ['button', 'BETA:beta'],
      ['button', ':'],
    ],
    liveViews: [
      ['button', 'ALPHA:alpha'],
      ['button', 'ALPHA:beta'],
      ['button', 'ALPHA:'],
    ],
  },
  {
    name: 'a helper closure retains its captured setup local while its argument updates',
    body: 'const prefix = props.label; function format(value:string){return prefix + ":" + value.toUpperCase()} return <button>{format(props.label)}</button>',
    labels: ['alpha', 'beta', ''],
    views: [
      ['button', 'alpha:ALPHA'],
      ['button', 'beta:BETA'],
      ['button', ':'],
    ],
    liveViews: [
      ['button', 'alpha:ALPHA'],
      ['button', 'alpha:BETA'],
      ['button', 'alpha:'],
    ],
  },
  {
    name: 'a recursive helper reaches its base case and remains callable after updates',
    body: 'function suffix(value:string):string{return value.length === 0 ? "!" : value.charAt(0) + suffix(value.slice(1))} return <button>{suffix(props.label)}</button>',
    labels: ['ab', '', 'z'],
    views: [
      ['button', 'ab!'],
      ['button', '!'],
      ['button', 'z!'],
    ],
  },
  {
    name: 'grouped empty cases fall through to the shared return',
    body: 'switch(props.label){case "x":case "alias":return <span>group</span>;default:return <button>{props.label}</button>}',
    labels: ['alias', 'x', 'other', 'alias'],
    views: [
      ['span', 'group'],
      ['span', 'group'],
      ['button', 'other'],
      ['span', 'group'],
    ],
  },
  {
    name: 'a default in the middle does not hide a later matching case',
    body: 'switch(props.label){case "x":return <span>x</span>;default:return <button>{props.label}</button>;case "y":return <strong>y</strong>}',
    labels: ['y', 'missing', 'x', 'y'],
    views: [
      ['strong', 'y'],
      ['button', 'missing'],
      ['span', 'x'],
      ['strong', 'y'],
    ],
  },
  {
    name: 'case matching is strict rather than coercing a numeric label',
    body: 'switch(props.label){case 1:return <span>number</span>;case "1":return <button>string</button>;default:return <p>{props.label}</p>}',
    labels: ['1', 'other', '', '1'],
    views: [
      ['button', 'string'],
      ['p', 'other'],
      ['p', ''],
      ['button', 'string'],
    ],
  },
  {
    name: 'break exits the switch to the continuation rather than the next case',
    body: 'switch(props.label){case "skip":break;case "x":return <span>x</span>;default:break;}return <button>{props.label}</button>',
    labels: ['skip', 'x', 'other', 'skip'],
    views: [
      ['button', 'skip'],
      ['span', 'x'],
      ['button', 'other'],
      ['button', 'skip'],
    ],
  },
  {
    name: 'each evaluation reads the discriminant once and case labels in lazy authored order',
    body: 'switch(props.label + props.probe.discriminant){case props.probe.first:return <span>x</span>;default:return <button>{props.label}</button>;case props.probe.second:return <strong>y</strong>}',
    labels: ['y', 'x', 'missing', 'y'],
    views: [
      ['strong', 'y'],
      ['span', 'x'],
      ['button', 'missing'],
      ['strong', 'y'],
    ],
    traces: [
      ['read', 'case:x', 'case:y'],
      ['read', 'case:x'],
      ['read', 'case:x', 'case:y'],
      ['read', 'case:x', 'case:y'],
    ],
  },
];

const TAG = 'oe-control-flow';

const PROBES: readonly Probe[] = [
  ['discriminant', '', 'read'],
  ['first', 'x', 'case:x'],
  ['second', 'y', 'case:y'],
];
const withIslandPage = useGeneratedElementBrowser();

function bundleScenario(scenario: ControlFlowScenario): Promise<string> {
  const withProbe = scenario.traces !== undefined;
  const source = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${TAG}', root: 'shadow', hydrate: 'load',
  properties: { label: { default: '' }${withProbe ? ', probe: { attribute: false, default: {} }' : ''} },
});
export default function ControlFlow(props: {
  label: string;
  ${withProbe ? 'probe: { discriminant: string; first: string; second: string };' : ''}
}) { ${scenario.body} }
`;
  // Compile inside each test, not a shared hook: every missing authored form
  // must fail independently, rather than becoming a skipped browser test.
  const compiled = compileGeneratedElementIfAdmitted(source, '/proj/control-flow.tsx', {
    site: { tag: TAG, root: 'shadow' },
  });
  if (compiled === null) throw new Error('the lane did not own /proj/control-flow.tsx');
  expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
    expect.any(String),
  );
  return bundleTestIsland(compiled);
}

// LOCAL generated-artifact proof in real Chromium, using the production runtime.
describe('Alpha19 authored control flow: SSR, mount, zero-write claim and updates', () => {
  test.each(SCENARIOS)(
    '$name',
    async (scenario) => {
      const code = await bundleScenario(scenario);
      await proveLabelScenario(
        withIslandPage,
        code,
        TAG,
        scenario,
        scenario.traces === undefined ? undefined : PROBES,
      );
    },
    60_000,
  );
});

describeChildConditionalScalars(withIslandPage);
