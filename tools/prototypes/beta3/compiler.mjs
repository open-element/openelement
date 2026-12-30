import ts from 'typescript';
import assert from 'node:assert/strict';

// In-memory proof of the boundary rules. This is not the production TSX compiler.
const sources = new Map(
  Object.entries({
    'counter.tsx': `import { signal as s } from '@openelement/element';
    export default function Counter(props) { const n = s(props.initial); return <button>{n.value}</button> }`,
    'barrel.tsx': `export { default } from './counter';`,
    'page.tsx': `import Counter from './barrel';
    export default function Page() { return <main><Counter initial={2}/></main> }`,
    'bad.tsx': `import Counter from './counter';
    export default function Page() { return <Counter onFormat={() => 'x'}/> }`,
    'unknown.tsx': `import { useCounter } from './external';
    export default function Page() { const n = useCounter(); return <span>{n.value}</span> }`,
    'external.tsx': `export function useCounter() { return 1 }`,
    'explicit.tsx': `import { defineElement } from '@openelement/element';
    function Widget() { return <span/> } export default defineElement(Widget, { island: true });`,
  }),
);
const cache = new Map();
function analyze(file, visiting = new Set()) {
  if (cache.has(file)) return cache.get(file);
  if (visiting.has(file)) throw Error(`Cyclic export ${file}`);
  const source = sources.get(file);
  if (!source) throw Error(`Unknown module ${file}`);
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const imports = new Map();
  const diagnostics = [];
  const children = [];
  let reason;
  const location = (node) => {
    const pos = ast.getLineAndCharacterOfPosition(node.getStart(ast));
    return `${file}:${pos.line + 1}:${pos.character + 1}`;
  };
  const resolve = (specifier) => specifier.replace(/^\.\//, '') + '.tsx';
  for (const statement of ast.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier &&
      statement.exportClause?.getText(ast) === '{ default }'
    ) {
      const result = analyze(resolve(statement.moduleSpecifier.text), new Set([...visiting, file]));
      cache.set(file, result);
      return result;
    }
    if (!ts.isImportDeclaration(statement)) continue;
    const spec = statement.moduleSpecifier.text;
    const clause = statement.importClause;
    if (clause?.name) imports.set(clause.name.text, { spec, name: 'default' });
    if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      for (const item of clause.namedBindings.elements)
        imports.set(item.name.text, { spec, name: (item.propertyName ?? item.name).text });
    }
  }
  const primitives = new Set([
    'signal',
    'computed',
    'effect',
    'onConnect',
    'onDispose',
    'onError',
    'onPropertyChange',
    'provideContext',
    'useContext',
    'ref',
    'useHost',
  ]);
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const imported = imports.get(node.expression.text);
      if (imported?.spec === '@openelement/element' && primitives.has(imported.name))
        reason ??= `${location(node)} ${imported.name}()`;
      else if (
        imported?.spec === '@openelement/element' &&
        imported.name === 'defineElement' &&
        node.arguments[1]?.getText(ast).includes('island: true')
      )
        reason ??= `${location(node)} island`;
      else if (imported?.spec.startsWith('.'))
        diagnostics.push({
          code: 'OE-ISLAND-UNKNOWN',
          loc: location(node),
          reason: 'Imported call has unknown effects',
          fix: 'Declare the component boundary explicitly',
        });
    }
    if (ts.isJsxAttribute(node) && /^on[A-Z]/.test(node.name.getText(ast)))
      reason ??= `${location(node)} event`;
    if (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) {
      const binding = imports.get(node.tagName.getText(ast));
      if (binding?.spec.startsWith('.')) {
        const child = analyze(resolve(binding.spec), new Set([...visiting, file]));
        children.push({ file: child.file, live: child.live });
        if (child.live)
          for (const attr of node.attributes.properties) {
            if (
              ts.isJsxAttribute(attr) &&
              attr.initializer &&
              ts.isJsxExpression(attr.initializer) &&
              attr.initializer.expression &&
              (ts.isArrowFunction(attr.initializer.expression) ||
                ts.isFunctionExpression(attr.initializer.expression))
            )
              diagnostics.push({
                code: 'OE-ISLAND-001',
                loc: location(attr),
                reason: 'Function crosses a live boundary',
                fix: 'Pass data and move the callback into the live component',
              });
          }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  const result = {
    file,
    live: diagnostics.length ? null : !!reason,
    reason,
    children,
    diagnostics,
  };
  cache.set(file, result);
  return result;
}
function validateValue(value, seen = new Set()) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || seen.has(value)) return false;
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) return false;
  seen.add(value);
  const valid = Object.values(value).every((item) => validateValue(item, seen));
  seen.delete(value);
  return valid;
}
const page = analyze('page.tsx');
assert.equal(page.live, false);
assert.deepEqual(page.children, [{ file: 'counter.tsx', live: true }]);
assert.match(analyze('counter.tsx').reason, /signal/);
assert.equal(analyze('bad.tsx').diagnostics[0].code, 'OE-ISLAND-001');
assert.equal(analyze('unknown.tsx').diagnostics[0].code, 'OE-ISLAND-UNKNOWN');
assert.equal(analyze('unknown.tsx').live, null);
assert.equal(analyze('explicit.tsx').live, true);
const cycle = {};
cycle.self = cycle;
for (const value of [() => {}, Symbol(), 1n, NaN, new Date(), cycle, { x: undefined }])
  assert.equal(validateValue(value), false);
assert.equal(validateValue({ x: [1, null, 'a'] }), true);
console.log(
  JSON.stringify(
    {
      page,
      counter: analyze('counter.tsx'),
      bad: analyze('bad.tsx'),
      unknown: analyze('unknown.tsx'),
      explicit: analyze('explicit.tsx'),
    },
    null,
    2,
  ),
);
