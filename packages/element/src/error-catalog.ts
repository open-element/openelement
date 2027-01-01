/** Stable diagnostic codes thrown by the Element runtime and server entries. */
export const errorCodes: readonly string[] = Object.freeze(
  [
    'OE_ANCHOR_DETACHED',
    'OE_EACH_DUPLICATE_KEY',
    'OE_FORM_NOT_ASSOCIATED',
    'OE_INVALID_TAG_NAME',
    'OE_JSX_OUTSIDE_COMPILER',
    'OE_NO_ACTIVE_HOST',
    'OE_PACKAGE_BUILD_NOT_IMPLEMENTED',
    'OE_PATH_UNRESOLVED',
    'OE_SSR_ASYNC_CHILD',
    'OE_SSR_TEXT_THENABLE',
    'OE_UNSAFE_ATTR_NAME',
    'OE_UNSAFE_HTML',
    'OE_UNSAFE_TAG_NAME',
    'OE_UNSAFE_URL_SINK',
    'OE_VITE_NOT_IMPLEMENTED',
  ].sort(),
);
