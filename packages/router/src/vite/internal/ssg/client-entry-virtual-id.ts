/** Build, dev, invalidation and manifest lookup share this Vite module identity. */
export const VIRTUAL_CLIENT_ENTRY_ID = 'virtual:open-client-entry';

export const RESOLVED_CLIENT_ENTRY_ID: string = '\0' + VIRTUAL_CLIENT_ENTRY_ID;
