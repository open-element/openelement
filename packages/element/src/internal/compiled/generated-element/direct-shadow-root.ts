/** Shadow/DSD open-root resolution shared by shadow direct drivers. */
import { frameworkError, RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import type { DirectRoot } from './direct-common.ts';

const ROOT_MODE_MISMATCH = 'OEIR_SHELL_ROOT_MODE_MISMATCH';
const ROOT_OPTION_MISMATCH = 'OEIR_SHELL_ROOT_OPTION_MISMATCH';
const ATTACH_SHADOW_FAILED = 'OEIR_SHELL_ATTACH_SHADOW_FAILED';
const DSD_NOT_ADOPTED = 'OEIR_SHELL_DSD_NOT_ADOPTED';

function rootFail(code: string, detail: string, cause?: Error): never {
  throw frameworkError(code, RUNTIME_MESSAGES_ENABLED ? `[generated-element] ${detail}` : code, {
    phase: 'csr',
    cause,
  });
}

export function resolveOpenRootDirect(
  host: HTMLElement,
  delegatesFocus: boolean,
): DirectRoot<ShadowRoot> & { readonly kind: 'open' } {
  for (let child = host.firstElementChild; child !== null; child = child.nextElementSibling) {
    if (
      child.localName === 'template' &&
      child.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
      child.hasAttribute('shadowrootmode')
    ) {
      rootFail(
        DSD_NOT_ADOPTED,
        RUNTIME_MESSAGES_ENABLED
          ? 'a direct child template[shadowrootmode] was not adopted'
          : DSD_NOT_ADOPTED,
      );
    }
  }
  const existing = host.shadowRoot;
  const local = (
    host.constructor as { __oeScopedElements?: Record<string, CustomElementConstructor> }
  ).__oeScopedElements;
  let registry = host.customElementRegistry;
  if (local) {
    registry = new CustomElementRegistry();
    for (const [tag, constructor] of Object.entries(local)) {
      try {
        registry.define(tag, constructor);
      } catch (error) {
        rootFail(
          ROOT_OPTION_MISMATCH,
          RUNTIME_MESSAGES_ENABLED ? 'invalid scoped definition' : ROOT_OPTION_MISMATCH,
          error as Error,
        );
      }
    }
  }
  if (existing !== null) {
    if (existing.mode !== 'open') {
      rootFail(
        ROOT_MODE_MISMATCH,
        RUNTIME_MESSAGES_ENABLED ? 'descriptor requests an open root' : ROOT_MODE_MISMATCH,
      );
    }
    if ((existing.delegatesFocus === true) !== delegatesFocus) {
      rootFail(
        ROOT_OPTION_MISMATCH,
        RUNTIME_MESSAGES_ENABLED
          ? 'delegatesFocus mismatch on existing root'
          : ROOT_OPTION_MISMATCH,
      );
    }
    if (local) {
      if (existing.customElementRegistry !== null) {
        rootFail(
          ROOT_OPTION_MISMATCH,
          RUNTIME_MESSAGES_ENABLED
            ? 'scoped owner needs a deferred declarative root'
            : ROOT_OPTION_MISMATCH,
        );
      }
      registry!.initialize(existing);
    } else if (existing.customElementRegistry === null) {
      const outer = host.customElementRegistry;
      if (!outer || outer === host.ownerDocument.defaultView?.customElements) {
        rootFail(
          ROOT_OPTION_MISMATCH,
          RUNTIME_MESSAGES_ENABLED
            ? 'initialize the scoped registry before claim'
            : ROOT_OPTION_MISMATCH,
        );
      }
      outer.initialize(existing);
    }
    return { kind: 'open', root: existing, created: false };
  }
  try {
    const root = host.attachShadow({
      mode: 'open',
      delegatesFocus,
      customElementRegistry: registry,
    });
    return { kind: 'open', root, created: true };
  } catch (error) {
    return rootFail(
      ATTACH_SHADOW_FAILED,
      RUNTIME_MESSAGES_ENABLED ? 'attachShadow failed' : ATTACH_SHADOW_FAILED,
      error instanceof Error ? error : new Error(String(error)),
    );
  }
}
