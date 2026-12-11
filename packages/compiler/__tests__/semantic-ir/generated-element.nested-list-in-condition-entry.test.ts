/** Claim a list nested in a conditional branch inside a keyed list entry.
 * The parsed server DOM survives branch swaps, disconnect and reconnect.
 */
import { describe, expect, test } from 'vitest';
import { useShadowClaimLifecycle } from './testlib/generated-element-lifecycle.ts';

interface Row {
  readonly id: string;
  readonly label: string;
  readonly on: boolean;
  readonly tags: readonly string[];
}

const TAG = 'oe-claimable-nested-list-in-cond-entry';

const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({\n' +
  `  tag: '${TAG}',\n` +
  "  hydrate: 'load',\n" +
  "  root: 'shadow',\n" +
  '  properties: { items: { attribute: false, default: [] } },\n' +
  '});\n';

/** list inside condition inside list entry — the shape A3 newly admits. */
const BODY = `  return (
    <ul>
      {props.items.map((item) => (
        <li key={item.id}>
          {item.on ? (
            <ul class="tags">
              {item.tags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          ) : (
            <i class="off">{item.label}</i>
          )}
        </li>
      ))}
    </ul>
  );`;

const SOURCE =
  SIDECAR +
  'function Root(props: { items: Array<{ id: string; label: string; on: boolean; tags: string[] }> }) {\n' +
  BODY +
  '\n}\nexport default Root;\n';

const drive = useShadowClaimLifecycle();

describe('a list inside a condition inside a list entry', () => {
  test('SSR bytes are claimed in place and survive disconnect, reconnect and prop updates', async () => {
    const first: Row[] = [
      { id: 'a', label: 'A', on: true, tags: ['x', 'y'] },
      { id: 'b', label: 'B', on: false, tags: [] },
    ];
    const swapped: Row[] = [
      { id: 'a', label: 'A2', on: false, tags: ['x', 'y'] },
      { id: 'b', label: 'B2', on: true, tags: ['z'] },
    ];
    const trimmed: Row[] = [{ id: 'a', label: 'A3', on: true, tags: ['q'] }];
    const result = await drive(TAG, SOURCE, { items: first }, [
      { kind: 'update', props: { items: swapped } },
      { kind: 'disconnect' },
      { kind: 'reconnect' },
      { kind: 'update', props: { items: trimmed } },
    ]);

    expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
    expect(result.errors, 'the window must report no uncaught error').toEqual([]);
    expect(result.server, 'the SSR bytes must render the nested list per entry').toEqual({
      structure: 'ul li ul.tags li li li i.off',
      text: 'xyB',
    });
    expect(result.initial, 'the claim must keep the server DOM').toEqual({
      structure: 'ul li ul.tags li li li i.off',
      text: 'xyB',
    });
    expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
    expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
    expect(result.stages, 'the claimed entries stay live through the whole lifecycle').toEqual([
      {
        kind: 'update',
        attached: true,
        dom: { structure: 'ul li i.off li ul.tags li', text: 'A2z' },
      },
      {
        kind: 'disconnect',
        attached: false,
        dom: { structure: 'ul li i.off li ul.tags li', text: 'A2z' },
      },
      {
        kind: 'reconnect',
        attached: true,
        dom: { structure: 'ul li i.off li ul.tags li', text: 'A2z' },
      },
      {
        kind: 'update',
        attached: true,
        dom: { structure: 'ul li ul.tags li', text: 'q' },
      },
    ]);
  }, 180_000);
});
