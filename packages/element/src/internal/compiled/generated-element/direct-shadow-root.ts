/** Shadow/DSD open-root resolution shared by shadow direct drivers. */
import {
  ATTACH_SHADOW_FAILED,
  DSD_NOT_ADOPTED,
  ROOT_MODE_MISMATCH,
  ROOT_OPTION_MISMATCH,
  rootFail,
  type DirectRoot,
} from './direct-common.ts';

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
      rootFail(DSD_NOT_ADOPTED, 'a direct child template[shadowrootmode] was not adopted');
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
        rootFail(ROOT_OPTION_MISMATCH, 'invalid scoped definition', error as Error);
      }
    }
  }
  if (existing !== null) {
    if (existing.mode !== 'open') {
      rootFail(ROOT_MODE_MISMATCH, 'descriptor requests an open root');
    }
    if ((existing.delegatesFocus === true) !== delegatesFocus) {
      rootFail(ROOT_OPTION_MISMATCH, 'delegatesFocus mismatch on existing root');
    }
    if (local) {
      if (existing.customElementRegistry !== null) {
        rootFail(ROOT_OPTION_MISMATCH, 'scoped owner needs a deferred declarative root');
      }
      registry!.initialize(existing);
    } else if (existing.customElementRegistry === null) {
      const outer = host.customElementRegistry;
      if (!outer || outer === host.ownerDocument.defaultView?.customElements) {
        rootFail(ROOT_OPTION_MISMATCH, 'initialize the scoped registry before claim');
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
      'attachShadow failed',
      error instanceof Error ? error : new Error(String(error)),
    );
  }
}
