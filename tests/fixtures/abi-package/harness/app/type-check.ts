import type { LeafProps } from '@acme/leaf-kit/leaf';
import { Leaf } from '@acme/leaf-kit/leaf';
import type { BadgeProps } from '@acme/leaf-kit/badge';

/**
 * The harness's declaration check: the packaged `Leaf` must be usable from the
 * fresh app's TSX with its published prop type (a missing or source-only
 * declaration fails this file's typecheck, which is the C2 "missing types"
 * closure).
 */
const typedProps: LeafProps = { label: 'typed' };

export const label: string = typedProps.label;
export const leaf: (props: LeafProps) => unknown = Leaf;

/** `BadgeProps` is exported by the same package's second declaration. */
export type BadgeShape = BadgeProps;
