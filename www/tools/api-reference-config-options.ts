/**
 * The API-reference application config option table: it renders the members of
 * the router's `OpenElementOptions` type — the type an
 * `openelement.config.ts` default export is checked against — as the
 * reference page's option rows.
 *
 * Split out of `generate-api-reference.ts` (Alpha18 wave-5 size pass); the
 * declaration below is the original file's text, moved verbatim, and reuses
 * the surface module's TypeScript option-bag machinery so the table has ONE
 * renderer.
 */
import { join } from 'node:path';
import ts from 'typescript';
import {
  optionRows,
  programOptions,
  repoRoot,
  resolveAlias,
  type OptionRecord,
} from './api-reference-surface.ts';

/**
 * The application config option table's source: the type an
 * `openelement.config.ts` default export is checked against. `defineConfig`
 * (the router's config entry, #1411) declares its parameter as this type, so
 * the table below is the config surface's own declaration rendered — never a
 * hand-kept copy.
 */
const CONFIG_TYPE = { entry: 'packages/router/src/vite/index.ts', type: 'OpenElementOptions' };

/** The application config option table, rendered from the config options type. */
export function readConfigOptions(paths: Record<string, string[]>): OptionRecord[] {
  const entry = join(repoRoot, CONFIG_TYPE.entry);
  const program = ts.createProgram([entry], programOptions(paths));
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(entry);
  if (!source) throw new Error(`TypeScript did not load config type entry ${CONFIG_TYPE.entry}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  const configSymbol = moduleSymbol
    ? checker
        .getExportsOfModule(moduleSymbol)
        .find((symbol) => symbol.getName() === CONFIG_TYPE.type)
    : undefined;
  if (!configSymbol) {
    throw new Error(`${CONFIG_TYPE.entry} does not export ${CONFIG_TYPE.type}`);
  }
  const target = resolveAlias(checker, configSymbol);
  const bag = checker.getDeclaredTypeOfSymbol(target);
  const rows: OptionRecord[] = [];
  optionRows(bag, { checker, visited: new Set([bag.id]), depth: 1 }, '', rows);
  if (rows.length === 0) {
    throw new Error(`${CONFIG_TYPE.type} has no option members to render`);
  }
  return rows;
}
