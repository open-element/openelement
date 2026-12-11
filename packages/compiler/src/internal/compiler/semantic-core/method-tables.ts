/**
 * Each semantic pass contributes methods to a single state machine. Defer
 * prototype writes until first construction so importing a compiler module
 * has no installation side effects. Validate all names before publishing any.
 */
export function deferMethodTables(target: object, label: string, ...tables: object[]): () => void {
  let installed = false;
  return () => {
    if (installed) return;
    const descriptors: PropertyDescriptorMap = Object.create(null);
    for (const table of tables) {
      for (const [name, method] of Object.entries(table)) {
        if (Object.hasOwn(target, name) || Object.hasOwn(descriptors, name)) {
          throw new Error(`${label} '${name}' (two passes define it)`);
        }
        descriptors[name] = {
          value: method,
          writable: true,
          configurable: true,
          enumerable: false,
        };
      }
    }
    Object.defineProperties(target, descriptors);
    installed = true;
  };
}
