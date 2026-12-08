/**
 * S1-07 guard — the generated shell's reconnect claim path uses a RETAINED
 * props snapshot for the claim and then refreshes exactly the fields whose
 * live values changed (ADR-0183 amendment, 2026-12-02: "Reconnecting claims
 * the retained snapshot before refreshing the fields whose live values
 * changed").
 *
 * Why this is a registered seam rather than a rewrite: a generated claim picks
 * structure from props (a condition branch, a list entry), so the claim MUST
 * see the props that produced the retained DOM — claiming with live props
 * would mismatch the already-rendered structure after a prop changed while
 * disconnected. The post-claim refresh is the one place the live values win.
 *
 * This guard pins the two-phase contract end to end at the shell boundary:
 *   1. a reconnect claim performs NO DOM write when the retained snapshot
 *      matches the retained DOM, even though live props differ;
 *   2. after the connect completes, the changed field is refreshed through the
 *      tracked props channel, so the DOM catches up to the live value;
 *   3. the refreshed snapshot is what the NEXT reconnect claims with, so a
 *      second disconnect/reconnect cycle writes nothing again;
 *   4. live writes after the reconnect still flow normally.
 */
import { expect, test } from 'vitest';
import { installFacadeDom } from '../compiled-runtime/facade-dom.ts';

const dom = installFacadeDom();

const [{ createGeneratedElementClass }, { createRecipe }, { bindSignalWrites }] = await Promise.all(
  [
    import('../../src/internal/compiled/generated-element/shell.ts'),
    import('../../src/internal/compiled/runtime/recipe.ts'),
    import('../../src/internal/compiled/runtime/bindings.ts'),
  ],
);

interface Counters {
  claimWrites: number;
  liveWrites: number;
}

function registerReconnectGuard(tag: string): Counters {
  const counters: Counters = { claimWrites: 0, liveWrites: 0 };
  const ctor = createGeneratedElementClass({
    tag,
    root: 'light',
    properties: [{ name: 'value', attribute: null, type: 'string', default: '' }],
    createRecipe: (owner: unknown, host: unknown) =>
      createRecipe({
        definitionOwner: owner as never,
        mount: () => {
          throw new Error('the light reconnect guard claims existing DOM');
        },
        claim: (scope, _props, parent) => {
          const nodes = [...parent.childNodes];
          // The facade DOM shim exposes Text data via `.data` (no `nodeValue`
          // alias); the hand-built claim writes it the same way.
          const text = nodes[0] as unknown as { data: string };
          const readLive = (): string =>
            String((host as { props: Record<string, unknown> }).props.value);
          // Claim-time write: the claim host serves the RETAINED snapshot, so
          // this only writes when the delivered DOM disagrees with it.
          if (text.data !== readLive()) {
            text.data = readLive();
            counters.claimWrites += 1;
          }
          const deps = (
            host as { propDepsFor?: { select(names: string[]): readonly unknown[] } }
          ).propDepsFor?.select(['value']) ?? [(host as { propsChanged: unknown }).propsChanged];
          for (const dep of deps) {
            bindSignalWrites(scope, dep as never, 'reconnect guard value', () => {
              // The connect completes before this runs: the shell host serves
              // live props now, and the post-claim refresh is the one path.
              if (text.data !== readLive()) {
                text.data = readLive();
                counters.liveWrites += 1;
              }
            });
          }
          return nodes;
        },
        createProps: () => ({}),
      }) as never,
  }) as unknown as CustomElementConstructor;
  dom.registry.define(tag, ctor);
  return counters;
}

function mount(tag: string): {
  host: HTMLElement & { value: string };
  text: { data: string };
} {
  const host = dom.document.createElement(tag) as HTMLElement & Record<string, unknown>;
  // Property-only row: the delivered value comes from the live property (the
  // server seed path), not an attribute mirror.
  host.value = 'server';
  const text = dom.document.createTextNode('server');
  host.appendChild(text);
  dom.document.body.appendChild(host);
  return {
    host: host as unknown as HTMLElement & { value: string },
    text: text as unknown as { data: string },
  };
}

function detach(host: HTMLElement): void {
  host.parentNode?.removeChild(host);
}

function reattach(host: HTMLElement): void {
  dom.document.body.appendChild(host);
}

test('reconnect claims the retained snapshot, then refreshes only the changed field', () => {
  const tag = 'oe-reconnect-snapshot-guard';
  const counters = registerReconnectGuard(tag);
  const { host, text } = mount(tag);
  expect(text.data).toBe('server');
  expect(counters.claimWrites, 'the first claim adopts the matching delivered DOM').toBe(0);

  host.value = 'live';
  expect(text.data).toBe('live');
  expect(counters.liveWrites).toBe(1);

  detach(host);
  host.value = 'disconnected';
  counters.claimWrites = 0;
  counters.liveWrites = 0;

  // Phase 1: the claim sees the retained 'live' snapshot and writes nothing;
  // phase 2: the changed field is refreshed to 'disconnected' after connect.
  reattach(host);
  expect(counters.claimWrites, 'the reconnect claim must not write the retained DOM').toBe(0);
  expect(text.data, 'the post-claim refresh catches the disconnected write').toBe('disconnected');
  expect(counters.liveWrites, 'the refresh runs through the tracked props channel once').toBe(1);

  // The refreshed snapshot is what the next reconnect claims with.
  detach(host);
  counters.claimWrites = 0;
  counters.liveWrites = 0;
  reattach(host);
  expect(counters.claimWrites, 'a second reconnect claims the refreshed snapshot').toBe(0);
  expect(counters.liveWrites, 'nothing changed while disconnected: no refresh').toBe(0);
  expect(text.data).toBe('disconnected');

  host.value = 'after';
  expect(counters.liveWrites).toBe(1);
  expect(text.data).toBe('after');
  detach(host);
});
