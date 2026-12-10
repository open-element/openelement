/** Shared helpers for the M08 text-boundary browser suites. */
import {
  compileFixture,
  createClaimSuite,
  type CompiledFixture as Fixture,
} from './testlib/m08-browser-harness.ts';
export { ssr, SETUPSUITE_TIMEOUT } from './testlib/m08-browser-harness.ts';
import type { Page } from 'playwright';

export const FILE = '/proj/src/text-boundary-browser.tsx';

export const SOURCE = `import { signal } from '@openelement/element';
function Adjacent(props) {
  return <p>{props.a}: {props.b}</p>;
}
function StaticRuns(props) {
  return <p><>A</>B</p>;
}
function ConstantEmpty(props) {
  const label = '';
  return <p>{label}</p>;
}
function Empty(props) {
  const value = signal('');
  return <p>{value.value}</p>;
}
function RootText(props) {
  const value = signal('');
  return <>{value.value}</>;
}
function Child(props) {
  return <>{props.text}</>;
}
function Parent(props) {
  const value = signal('');
  return <div><Child text={value.value} /><i>after</i></div>;
}
function ChildSlot(props) {
  return <b>{props.text}</b>;
}
function ParentSlot(props) {
  const label = signal('');
  return <div><ChildSlot text={label.value} /><span>expected</span></div>;
}
function TableCell(props) {
  return <table><tbody><tr><td><p>{props.value}</p></td></tr></tbody></table>;
}
`;

export function fixture(source = SOURCE): Fixture {
  return compileFixture(source, FILE);
}

const suite = createClaimSuite('M08-text-boundary');
export const { setupSuite, teardownSuite } = suite;
export let page: Page;

export interface Prepared {
  readonly generated: Fixture;
}

export async function prepare(): Promise<Prepared> {
  const generated = fixture();
  page = await suite.newPage(generated);
  return { generated };
}

export interface PairSnapshot {
  readonly claimError: string | null;
  readonly claimMutations: number;
  readonly nodes: readonly string[];
  readonly sameRoot: boolean;
  readonly sameStart: boolean;
  readonly sameEnd: boolean;
  readonly textA: string;
  readonly textB: string;
  readonly staticText: string;
  readonly updateMutations: readonly string[];
  readonly textBNodeSame: boolean;
  readonly startSameAfterUpdate: boolean;
  readonly endSameAfterUpdate: boolean;
  readonly afterDefaultDispose: number;
  readonly afterDetachDispose: number;
}
