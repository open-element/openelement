import { OpenElementError } from '@openelement/protocol/errors';
import type { ComponentManifest } from '@openelement/protocol/manifest';

export type { ComponentManifest };

/** Wave-1 placeholder options for the component package builder. */
export interface ComponentPackageBuildOptions {
  readonly [key: string]: unknown;
}

/** Result shape of a component package build. */
export interface BuiltComponentPackage {
  readonly manifest: ComponentManifest;
  readonly files?: readonly string[];
}

/** Wave-1 placeholder for the Node-only component package builder. */
export function buildComponentPackage(_options: ComponentPackageBuildOptions): Promise<never> {
  return Promise.reject(
    new OpenElementError(
      'OE_PACKAGE_BUILD_NOT_IMPLEMENTED',
      'Component package building is wired in Wave 2',
    ),
  );
}
