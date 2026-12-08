/**
 * The ONE installer for the receiver-typed method tables the semantic core's
 * three state machines split their passes into: the function-component
 * frontend builder, the server-component lowering and the lexical scope
 * resolver.
 *
 * Each of the three classes is a single state machine whose passes live in
 * sibling modules as `{ name: method }` tables; the class installs those
 * tables on its prototype after its declaration. A collision is a programming
 * error (one pass shadowing another) and fails loudly at module evaluation
 * instead of silently choosing a winner, and the property descriptor matches a
 * class method's: non-enumerable, writable, configurable. The three copies of
 * this rule used to drift one message string at a time; the owner is here, and
 * every installer passes its own noun phrase so the diagnostic still names the
 * builder the author touched.
 */

/**
 * Install one pass's method table on a shared prototype.
 *
 * @param target the class prototype the passes are installed on
 * @param table the pass module's receiver-typed method table
 * @param label the collision sentence prefix, e.g.
 *   `'lower-program: duplicate lowering method'`
 */
export function installMethods(target: object, table: object, label: string): void {
  for (const [name, method] of Object.entries(table)) {
    if (Object.prototype.hasOwnProperty.call(target, name)) {
      throw new Error(`${label} '${name}' (two passes define it)`);
    }
    Object.defineProperty(target, name, {
      value: method,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
}
