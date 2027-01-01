/** Shared direct-element driver skeleton and compile-time option shapes. */
import { frameworkError, RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import type { LifetimeScope } from '../lifetime-scope.ts';
import type { RecoveryFunction } from './driver-ownership.ts';
import type { RecoveringRegionOutcome, RegionState } from './driver-ownership.ts';

type Bindings = Readonly<Record<string, unknown>>;

export interface DirectInstanceHost {
  readonly props: Bindings;
  readonly propsChanged?: unknown;
  readonly propDepsFor?: unknown;
  readonly __oe_hostElement?: HTMLElement;
  readonly __oe_states?: undefined;
}

export interface DirectStyleScope {
  disconnect(): void;
}

export interface DirectStyleSupport {
  connect(
    current: DirectStyleScope | null,
    constructor: unknown,
    root: HTMLElement | ShadowRoot,
    canAdoptDeclared: boolean,
  ): DirectStyleScope | null;
}

export interface DirectThemeSupport {
  connect(host: HTMLElement): void;
  disconnect(host: HTMLElement): void;
}

export interface DirectDriverOptions {
  readonly tag: string;
  readonly delegatesFocus?: boolean;
  readonly createInstance?: (owner: LifetimeScope, host?: DirectInstanceHost) => Bindings;
  readonly recoverClaim?: RecoveryFunction;
  readonly loadClaimRecovery?: () => Promise<RecoveryFunction>;
  readonly styleSupport?: DirectStyleSupport;
  readonly themeSupport?: DirectThemeSupport;
}

export interface DirectRecipeOptions extends DirectDriverOptions {
  readonly createRecipe: (
    owner: LifetimeScope,
    host: {
      readonly bindings: Bindings;
      readonly props: Bindings;
      readonly retained: readonly Node[] | null;
      readonly propsChanged?: unknown;
      readonly propDepsFor?: unknown;
      readonly __oe_hostElement: HTMLElement;
      readonly __oe_states?: undefined;
    },
  ) => import('../runtime/recipe.ts').Recipe<Record<string, unknown>>;
}

export interface DirectLeafHost {
  readonly bindings: Bindings;
  readonly props: Bindings;
  readonly propDeps: readonly unknown[];
  readonly propDepsFor?: unknown;
  readonly propsChanged?: unknown;
  readonly retained: readonly Node[] | null;
  readonly __oe_hostElement: HTMLElement;
  readonly __oe_states?: undefined;
}

export interface DirectShadowProjectionOptions extends DirectDriverOptions {
  readonly source?: string;
  readonly mount: (owner: LifetimeScope, props: Bindings, host: DirectLeafHost) => Node[];
  readonly claim: (
    owner: LifetimeScope,
    props: Bindings,
    host: DirectLeafHost,
    root: HTMLElement | ShadowRoot,
  ) => Node[];
}

export const emptyProps: Bindings = Object.freeze(Object.create(null));

export type DirectRoot<R> = {
  readonly kind?: 'light' | 'open';
  readonly root: R;
  readonly created: boolean;
};
export type ResolveRoot<R> = (
  host: HTMLElement,
  state: { root: DirectRoot<R> | null },
) => DirectRoot<R>;
export interface DirectProjectOptions {
  readonly allowRecovery: boolean;
  readonly instance: LifetimeScope | null;
  readonly element: HTMLElement;
}

export type Project<R> = (
  state: {
    readonly bindings: Bindings | null;
    readonly ownedNodes: readonly Node[] | null;
    regionState: RegionState;
  },
  owner: LifetimeScope,
  root: R,
  projection: DirectProjectOptions,
) => RecoveringRegionOutcome;

export const ROOT_MODE_MISMATCH = 'OEIR_SHELL_ROOT_MODE_MISMATCH';
export const ROOT_OPTION_MISMATCH = 'OEIR_SHELL_ROOT_OPTION_MISMATCH';
export const ATTACH_SHADOW_FAILED = 'OEIR_SHELL_ATTACH_SHADOW_FAILED';
export const DSD_NOT_ADOPTED = 'OEIR_SHELL_DSD_NOT_ADOPTED';

export function rootFail(code: string, detail?: string, cause?: Error): never {
  throw frameworkError(
    code,
    RUNTIME_MESSAGES_ENABLED ? `[generated-element] ${detail ?? code}` : code,
    { phase: 'csr', cause },
  );
}

export function recoveryOptions(
  options: DirectDriverOptions,
): { recover?: RecoveryFunction } | { loadRecover?: () => Promise<RecoveryFunction> } {
  return options.recoverClaim !== undefined
    ? { recover: options.recoverClaim }
    : options.loadClaimRecovery !== undefined
      ? { loadRecover: options.loadClaimRecovery }
      : {};
}

export const lightRoot: ResolveRoot<HTMLElement> = (host, state) => {
  if (state.root === null) {
    if (host.shadowRoot !== null) rootFail(ROOT_MODE_MISMATCH, 'light root found a shadow root');
    state.root = { kind: 'light', root: host, created: false };
  }
  return state.root;
};
