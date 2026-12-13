/** Shared helpers for the M08 text-boundary browser suite. */
import {
  claimPage,
  compileFixture,
  createClaimSuite,
  type CompiledFixture as Fixture,
} from './testlib/m08-browser-harness.ts';
export { ssr, SETUPSUITE_TIMEOUT } from './testlib/m08-browser-harness.ts';
import type { JSHandle } from 'playwright';
import { onTestFinished } from 'vitest';

const FILE = '/proj/src/text-boundary-browser.tsx';

const SOURCE = `import { signal } from '@openelement/element';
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

const suite = createClaimSuite('M08-text-boundary');
export const { setupSuite, teardownSuite } = suite;
let generated: Fixture | undefined;

export async function prepare(): Promise<{
  generated: Fixture;
  browser: JSHandle<ReturnType<typeof claimPage>>;
}> {
  generated ??= compileFixture(SOURCE, FILE);
  const page = await suite.newPage(generated);
  onTestFinished(() => page.close());
  return { generated, browser: await page.evaluateHandle(claimPage) };
}
