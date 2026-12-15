/** Exercise typed and setup-local attribute spreads through one mounted and claimed recipe. */

import { beforeAll, expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  bundleTestIsland,
  useGeneratedElementBrowser,
  type SsrIslandWindow,
} from './testlib/generated-element-browser.ts';

const TAG = 'oe-spread-fields';
const SOURCE = `
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: '${TAG}',
  hydrate: 'load',
  root: 'shadow',
  properties: {
    name: { default: '' },
    required: { default: false },
    tone: { default: '' },
    value: { default: '' },
  },
});

export default function Spread(props: {
  name: string;
  required: boolean;
  tone: string;
  value: string;
}) {
  const clicks = signal(0);
  const active = { 'data-tone': props.tone, 'data-removed': 'on', title: 'active' };
  const selected = props.required ? active : { 'data-tone': props.tone, 'data-removed': null, title: 'idle' };
  const local = selected;
  const classes = { class: ['spread', props.tone] };
  const handlers = { onClick: () => { clicks.value += 1; } };
  return (
    <div>
      <input id="spread" {...props} data-extra {...local} title="final" {...classes} />
      <button id="event" {...handlers}>{clicks.value}</button>
      <input id="after" {...props} name="fixed" />
      <input id="before" name="fixed" {...props} />
    </div>
  );
}
`;

interface SpreadHost extends HTMLElement {
  name: string;
  required: boolean;
  tone: string;
  value: string;
}

const withPage = useGeneratedElementBrowser();
let bundle: string;

beforeAll(async () => {
  const compiled = compileGeneratedElementIfAdmitted(SOURCE, '/proj/app/islands/spread.tsx', {
    site: { tag: TAG, root: 'shadow' },
  });
  expect(compiled).not.toBeNull();
  bundle = await bundleTestIsland(compiled!);
}, 240_000);

test.each(['mount', 'claim'] as const)(
  '%s preserves spread precedence and channels',
  async (phase) => {
    const { result, pageErrors } = await withPage(bundle, (page) =>
      page.evaluate(
        async ({ phase, tag }) => {
          const { Element, ssrHost } = (window as unknown as SsrIslandWindow).__oeTestIsland;
          const initialProps = { name: 'server', required: true, tone: 'warm', value: 'seed' };
          const frame = document.createElement('div');
          const html = phase === 'claim' ? ssrHost(initialProps) : '';
          if (phase === 'claim') frame.setHTMLUnsafe(html);
          const host = (frame.firstElementChild ?? document.createElement(tag)) as SpreadHost;
          if (phase === 'mount') frame.append(host);
          const borrowed = host.shadowRoot?.querySelector('#spread') ?? null;
          const observer = new MutationObserver(() => {});
          try {
            if (host.shadowRoot) {
              observer.observe(host.shadowRoot, {
                subtree: true,
                childList: true,
                attributes: true,
                characterData: true,
              });
            }
            customElements.define(tag, Element);
            Object.assign(host, initialProps);
            document.body.append(frame);
            const claimWrites = observer.takeRecords().map((record) => record.type);
            const root = host.shadowRoot!;
            const input = root.querySelector<HTMLInputElement>('#spread')!;
            const button = root.querySelector<HTMLButtonElement>('#event')!;
            const snapshot = () => ({
              name: input.getAttribute('name'),
              required: input.getAttribute('required'),
              tone: input.getAttribute('tone'),
              extra: input.getAttribute('data-extra'),
              title: input.title,
              localTone: input.getAttribute('data-tone'),
              localRequired: input.getAttribute('data-removed'),
              className: input.getAttribute('class'),
              value: input.value,
              after: root.querySelector('#after')!.getAttribute('name'),
              before: root.querySelector('#before')!.getAttribute('name'),
              clicks: button.textContent,
            });
            const initial = snapshot();
            Object.assign(host, { name: 'client', required: false, tone: 'cool', value: 'live' });
            button.click();
            await Promise.resolve();
            return {
              html,
              claimWrites,
              initial,
              updated: snapshot(),
              retained: root.querySelector('#spread') === input,
              adopted: borrowed === input,
            };
          } finally {
            observer.disconnect();
            frame.remove();
          }
        },
        { phase, tag: TAG },
      ),
    );

    expect(pageErrors).toEqual([]);
    expect(result.initial).toEqual({
      name: 'server',
      required: '',
      tone: 'warm',
      extra: 'true',
      title: 'final',
      localTone: 'warm',
      localRequired: 'on',
      className: 'spread warm',
      value: 'seed',
      after: 'fixed',
      before: 'server',
      clicks: '0',
    });
    expect(result.updated).toEqual({
      ...result.initial,
      name: 'client',
      required: null,
      tone: 'cool',
      value: 'live',
      before: 'client',
      clicks: '1',
    });
    expect(result.retained).toBe(true);
    if (phase === 'claim') {
      expect(result.html).toContain(
        '<input id="spread" name="server" required="" tone="warm" value="seed"',
      );
      expect(result.html).not.toContain('onClick=');
      expect(result.adopted).toBe(true);
      expect(result.claimWrites).toEqual([]);
    }
  },
);
