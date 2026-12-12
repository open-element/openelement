/** Shared helpers for the M08 text-boundary browser suite. */
import {
  compileFixture,
  createClaimSuite,
  type CompiledFixture as Fixture,
} from './testlib/m08-browser-harness.ts';
export { ssr, SETUPSUITE_TIMEOUT } from './testlib/m08-browser-harness.ts';
import type { JSHandle } from 'playwright';
import { onTestFinished } from 'vitest';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';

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

// This function runs in the fixture page. The handle keeps real DOM nodes,
// scopes and observers on the browser side of the Playwright boundary.
function helpers() {
  const { __oeRuntime: runtime, __oeModule: factories } = window as unknown as {
    __oeRuntime: RuntimePage;
    __oeModule: PageModule;
  };
  function parse(html: string) {
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    host.innerHTML = html;
    return host;
  }
  function observe(host: Element) {
    const mutations: string[] = [];
    const record = (records: MutationRecord[]) => {
      for (const change of records) mutations.push(change.type);
    };
    const observer = new MutationObserver(record);
    observer.observe(host, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    return {
      take() {
        record(observer.takeRecords());
        return mutations.splice(0);
      },
      disconnect() {
        observer.disconnect();
      },
    };
  }
  return { runtime, factories, parse, observe };
}

export async function prepare(): Promise<{
  generated: Fixture;
  browser: JSHandle<ReturnType<typeof helpers>>;
}> {
  generated ??= compileFixture(SOURCE, FILE);
  const page = await suite.newPage(generated);
  onTestFinished(() => page.close());
  return { generated, browser: await page.evaluateHandle(helpers) };
}
