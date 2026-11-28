import type { JSX } from '@openelement/element/jsx-runtime';

/** Props of the packaged `Badge` component. */
export interface BadgeProps {
  readonly text: string;
}

/** A precompiled recipe component; compose it from an island's JSX. */
export declare function Badge(props: BadgeProps): JSX.Element;
