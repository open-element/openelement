/** Compact open-root resolver for scalar shadow islands. */
import { frameworkError } from '@openelement/protocol/errors';
import type { DirectRoot } from './direct-common.ts';

const MODE = 'OEIR_SHELL_ROOT_MODE_MISMATCH';
const OPTION = 'OEIR_SHELL_ROOT_OPTION_MISMATCH';
const ATTACH = 'OEIR_SHELL_ATTACH_SHADOW_FAILED';
const DSD = 'OEIR_SHELL_DSD_NOT_ADOPTED';

function fail(code: string, cause?: Error): never {
  throw frameworkError(code, code, { phase: 'csr', cause });
}

export function resolveOpenRootScalar(
  host: HTMLElement,
  delegatesFocus: boolean,
): DirectRoot<ShadowRoot> & { readonly kind: 'open' } {
  if (host.querySelector(':scope > template[shadowrootmode]')) fail(DSD);
  const existing = host.shadowRoot;
  if (existing !== null) {
    if (existing.mode !== 'open') fail(MODE);
    if ((existing.delegatesFocus === true) !== delegatesFocus) fail(OPTION);
    if (existing.customElementRegistry === null) {
      const outer = host.customElementRegistry;
      if (!outer || outer === host.ownerDocument.defaultView?.customElements) fail(OPTION);
      outer.initialize(existing);
    }
    return { kind: 'open', root: existing, created: false };
  }
  try {
    return {
      kind: 'open',
      root: host.attachShadow({
        mode: 'open',
        delegatesFocus,
        customElementRegistry: host.customElementRegistry,
      }),
      created: true,
    };
  } catch (error) {
    return fail(ATTACH, error as Error);
  }
}
