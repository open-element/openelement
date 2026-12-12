/** Shared helpers for the M08 list browser claim suites. */
import {
  compileFixture,
  createClaimSuite,
  type CompiledFixture as Fixture,
} from './testlib/m08-browser-harness.ts';
export {
  type RuntimePage,
  type PageModule,
  ssr,
  SETUPSUITE_TIMEOUT,
} from './testlib/m08-browser-harness.ts';
import type { Page } from 'playwright';

export const FILE = '/proj/src/claim-list-browser.tsx';

export const SOURCE = `import { signal } from '@openelement/element';
function Keyed(props) {
  const items = signal([{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
function Unkeyed(props) {
  const items = signal(['a', 'b']);
  return <ul>{items.value.map((item) => <li>{item}</li>)}</ul>;
}
function Child() {
  return <b>child</b>;
}
function SharedList() {
  const items = signal([]);
  return <section><Child /><ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul></section>;
}
function DirectoryEntry(props) {
  const items = signal([{ id: 'a' }, { id: 'c' }]);
  return <ul>{items.value.map((item) => <li key={item.id}><b>x</b><i>y</i></li>)}</ul>;
}
`;

export function fixture(source = SOURCE): Fixture {
  return compileFixture(source, FILE);
}

const suite = createClaimSuite('M08-list');
export const { setupSuite, teardownSuite } = suite;
export let page: Page;

export async function prepare(generated = fixture()): Promise<Fixture> {
  page = await suite.newPage(generated);
  return generated;
}
