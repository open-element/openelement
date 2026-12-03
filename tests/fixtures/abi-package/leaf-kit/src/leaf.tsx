import './z-base.css';
import './leaf.css';

/** Props of the packaged `Leaf` component (a metric-free primitive slot in v1). */
export interface LeafProps {
  readonly label: string;
}

/** A precompiled recipe component; compose it from an island's JSX. */
export function Leaf(props: LeafProps) {
  return <p class='leaf'>{props.label}</p>;
}
