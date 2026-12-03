import { Leaf } from '@acme/leaf-kit/leaf';
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'light',
  ssr: true,
  // GH #1847 shape: this island COMPOSES a packaged component AND declares its
  // own sheet. The scan runs before the recipe facts exist, so the composing
  // shape must still deliver the authored sheet (the I5 row asserts it across
  // the three engines).
  styles: ['./stock-live.css'],
  // The typed props parameter below is the property authority; the sidecar
  // carries the SSR metadata (the consumer page renders `<stock-live label>`).
  properties: {
    label: { default: 'alpha' },
  },
});

/**
 * The consumer's LIFECYCLE island: it composes the packaged `Leaf` and owns one
 * local signal (the in-place update channel) plus one host property (the
 * parent-driven update channel, written while detached by the reconnect row).
 */
export default function StockLive(props: { label: string }) {
  const count = signal(0);
  return (
    <div class="live-card">
      <button id="bump" type="button" onClick={() => (count.value = count.value + 1)}>
        bump
      </button>
      <Leaf label={`${props.label}-${count.value}`} />
    </div>
  );
}
