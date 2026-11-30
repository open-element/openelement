import { Leaf } from '@acme/leaf-kit/leaf';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ root: 'light', ssr: true });

/**
 * The stock consumer's one island root: it composes the PACKAGED component by
 * JSX. No library TSX ships; the import resolves to the package's declared
 * compiled entry, which the stock Router validates before emitting the build.
 */
export default function StockCard() {
  return (
    <div class="card">
      <Leaf label="hello" />
    </div>
  );
}
