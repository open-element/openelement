import './z-base.css';
import './badge.css';

/** Props of the packaged `Badge` component. */
export interface BadgeProps {
  readonly text: string;
}

/** A precompiled recipe component; compose it from an island's JSX. */
export function Badge(props: BadgeProps) {
  return (
    <span class='badge' data-kind='static'>
      {props.text}
    </span>
  );
}
