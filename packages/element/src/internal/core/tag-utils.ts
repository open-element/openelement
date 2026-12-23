/**
 * ./tag-utils.ts — Tag name validation utility.
 *
 * Validates custom element tag names per the HTML Custom Elements specification:
 * - Must contain at least one hyphen
 * - Must start with a lowercase ASCII letter
 * - Must contain only lowercase ASCII letters, digits, hyphens, dots, and underscores
 * - Must not start with the reserved "xml" prefix
 * - Must not be one of the reserved names
 *
 * @module ./tag-utils.ts
 */

import { isValidTagName } from '@openelement/protocol/island';
import { AuthoringErrorCode, ERROR_PREFIX, OpenElementError } from './errors.ts';

// The single casing rule for custom-element attribute names is owned by the
// import-free protocol base (`../protocol/forbidden-sinks.ts`) so the compiler
// semantic core shares it without crossing its bundler-neutral import
// boundary; re-exported here for the core/authoring consumers.
export { camelToKebab } from '@openelement/protocol/forbidden-sinks';

export { isValidTagName };

/**
 * Assert that a tag name is a valid custom element name.
 *
 * @throws {Error} when the tag name is invalid.
 */
export function assertValidTagName(tagName: string): void {
  if (!isValidTagName(tagName)) {
    throw new OpenElementError(
      `${ERROR_PREFIX} "${tagName}" is not a valid custom element name. ` +
        'Use lowercase ASCII letters, digits, dots, underscores, and at least one hyphen.',
      { code: AuthoringErrorCode.INVALID_TAG_NAME, phase: 'validation' },
    );
  }
}
