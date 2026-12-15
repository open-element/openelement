import { isSafeAttributeName } from '@openelement/protocol/forbidden-sinks';
import { resolveIslandPropertyAttribute } from '@openelement/protocol/island';

/** Both readers validate the explicit spelling before checking the complete entry. */
export function normalizeIslandAttribute(name: string, value: string): string | null {
  const attribute = resolveIslandPropertyAttribute(name, value);
  return attribute !== null && isSafeAttributeName(attribute) ? attribute : null;
}

/** A property table owns one HTML attribute namespace, including implicit names. */
export function createIslandAttributeClaim(
  context: string,
  error: (message: string) => Error,
): (name: string, attribute: string | null | undefined, reflect: boolean) => string | null {
  const attributes = new Set<string>();
  return (name, attribute, reflect) => {
    const resolved =
      attribute === undefined ? resolveIslandPropertyAttribute(name, attribute) : attribute;
    if (resolved === null) {
      if (reflect) {
        throw error(
          `${context}.${name} cannot reflect without an attribute channel. ` +
            'Remove reflect: true, or declare an attribute name instead of attribute: false',
        );
      }
      return null;
    }
    if (attributes.has(resolved)) {
      throw error(
        `${context} declare attribute "${resolved}" more than once. ` +
          'Give each property a distinct attribute name (or attribute: false)',
      );
    }
    attributes.add(resolved);
    return resolved;
  };
}
