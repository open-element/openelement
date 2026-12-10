import { expect } from 'vitest';
import {
  type SsrIslandWindow,
  type useGeneratedElementBrowser,
} from './generated-element-browser.ts';

export type View = [tag: string, text: string, descendants?: string[]];
export type Probe = [name: string, value: string | boolean, traceEntry: string];

export interface LabelScenario {
  labels: string[];
  /** Fresh SSR runs setup again. */
  views: View[];
  /** An existing instance retains its setup snapshot. */
  liveViews?: View[];
  traces?: string[][];
}

/** Drive both phases in separate pages, preserving every getter read and server node. */
export async function proveLabelScenario(
  withIslandPage: ReturnType<typeof useGeneratedElementBrowser>,
  code: string,
  tag: string,
  scenario: LabelScenario,
  probes?: readonly Probe[],
  includeDescendants = false,
) {
  for (const phase of ['mount', 'claim'] as const) {
    const loaded = await withIslandPage(code, (page) =>
      page.evaluate(
        async ({ phase, labels, probes, includeDescendants, tag }) => {
          const api = (window as unknown as SsrIslandWindow).__oeTestIsland;
          const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
          const trace: string[] = [];
          // Trace every real getter read, while keeping the probe out of seed serialization.
          const probe = {};
          for (const [name, value, entry] of probes ?? []) {
            Object.defineProperty(probe, name, {
              enumerable: true,
              configurable: true,
              get() {
                trace.push(entry);
                return value;
              },
            });
          }
          const props = (label: string) =>
            probes === undefined
              ? { label }
              : Object.defineProperty({ label }, 'probe', { enumerable: true, get: () => probe });
          const view = (root: ShadowRoot): View[] =>
            Array.from(root.children, (node) =>
              includeDescendants
                ? [
                    node.localName,
                    node.textContent ?? '',
                    Array.from(node.querySelectorAll('*'), (child) => child.localName),
                  ]
                : [node.localName, node.textContent ?? ''],
            );
          const nodes = (root: ShadowRoot): Node[] => {
            const found: Node[] = [];
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
            for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
              found.push(node);
            }
            return found;
          };
          const ssr: View[][] = [];
          const ssrTraces: string[][] = [];
          const html = labels.map((label) => {
            const output = api.ssrHost(props(label));
            ssrTraces.push(trace.splice(0));
            const frame = document.createElement('div');
            frame.setHTMLUnsafe(output);
            const root = frame.firstElementChild?.shadowRoot;
            if (!root) throw new Error('SSR did not produce a declarative shadow root');
            ssr.push(view(root));
            return output;
          });
          const frame = document.createElement('div');
          if (phase === 'claim') frame.setHTMLUnsafe(html[0]!);
          else frame.append(document.createElement(tag));
          const host = frame.firstElementChild as HTMLElement & { label: string };
          Object.assign(host, props(labels[0]!));
          const serverRoot = host.shadowRoot;
          const serverNodes = serverRoot ? nodes(serverRoot) : [];
          const mutations: string[] = [];
          const observer = new MutationObserver((records) => {
            mutations.push(...records.map((record) => record.type));
          });
          if (serverRoot)
            observer.observe(serverRoot, {
              subtree: true,
              childList: true,
              characterData: true,
              attributes: true,
            });
          customElements.define(tag, api.Element);
          document.body.append(frame);
          await tick();
          mutations.push(...observer.takeRecords().map((record) => record.type));
          observer.disconnect();
          const root = host.shadowRoot!;
          const claimedNodes = nodes(root);
          const sameNodes =
            phase === 'claim' &&
            serverNodes.length > 0 &&
            root === serverRoot &&
            serverNodes.length === claimedNodes.length &&
            serverNodes.every((node, index) => node === claimedNodes[index]);
          const live = [view(root)];
          const liveTraces = [trace.splice(0)];
          for (const label of labels.slice(1)) {
            host.label = label;
            await tick();
            live.push(view(root));
            liveTraces.push(trace.splice(0));
          }
          frame.remove();
          return { ssr, ssrTraces, live, liveTraces, sameNodes, mutations };
        },
        { phase, labels: scenario.labels, probes, includeDescendants, tag },
      ),
    );
    const { result, pageErrors } = loaded;
    expect(pageErrors, phase).toEqual([]);
    expect(result.ssr, `${phase}: fresh SSR`).toEqual(scenario.views.map((view) => [view]));
    expect(result.live, `${phase}: initial output and updates`).toEqual(
      (scenario.liveViews ?? scenario.views).map((view) => [view]),
    );
    if (phase === 'claim') {
      expect(result.sameNodes, 'claim retains every server element, text and marker').toBe(true);
      expect(result.mutations, 'claim must not write matching server DOM').toEqual([]);
    }
    const traces = scenario.traces ?? scenario.labels.map(() => []);
    expect(result.ssrTraces, 'SSR evaluation order').toEqual(traces);
    expect(result.liveTraces, `${phase}/update evaluation order`).toEqual(traces);
  }
}
