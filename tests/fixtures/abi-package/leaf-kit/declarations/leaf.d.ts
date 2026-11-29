import type { JSX } from '@openelement/element/jsx-runtime';

/** Props of the packaged `Leaf` component (a metric-free primitive slot in v1). */
export interface LeafProps {
  readonly label: string;
}

/** A precompiled recipe component; compose it from an island's JSX. */
export declare function Leaf(props: LeafProps): JSX.Element;
