---
status: active
topic: M14 full-await definition
summary: The two admitted await positions in async server components and the located OEC9032 diagnostics.
---

# M14 full await

## Admitted positions

An async server function component settles every reached await before returning
HTML. An authored await occupies one of two positions in returned JSX.

| Position | Admitted spelling | Lowering |
| --- | --- | --- |
| **D1. Text child** | `{await load()}`, `{await load(<literal or props.field>)}`, or `{await props.field}` as the whole child | Pass the resolved value through the escaped server text helper `__t`. |
| **D2. Nested server-component prop** | `<Child value={await load()} />` with one leading await as the whole prop value | Pass the resolved value to the nested server function component by direct call. |

An awaited operand is a call to an authored identifier with literal or
`props.field` arguments, or a `props.field` read. The enclosing function or arrow
must be async. Alpha19 also admits block-bodied arrows with supported synchronous
guards and `const` declarations before a JSX return. The same two positions
apply to each reached return.

An async parent implicitly awaits a direct call to an async child. A sync
parent attempting that composition receives a located `OEC9032` diagnostic.
Marking the parent async allows the child to settle before parent HTML is
returned. The render path emits one complete HTML result and uses the existing
escaped text channel and attribute, URL and raw-HTML admission rules.

## Located refusals

The compiler reports `OEC9032` at the authored position. The position clause
identifies the refused shape and points to the closest admitted spelling.

| Refused shape | Admitted spelling |
| --- | --- |
| Attribute or custom-element host prop, including the `__ssr` host path | Await into D2 and pass the settled value from that child, or display it through D1. |
| Condition test or static branch expression | Await into D2, then branch synchronously in the nested component. |
| List item or mapper body, including its attributes | Await the whole list into D2, then map synchronously in the nested component. |
| A larger expression containing an await, or an invalid operand such as a member-expression callee or spread argument | Make the await the whole D1 or D2 value and use an admitted operand. |
| A nested component prop with more than one await or with await inside a larger expression | Use one whole-value await per prop. |
| A reserved callee such as `__h`, `__t`, `__ssr`, `eval`, or an imported server-component binding | Await an authored data function. Compose a server component by JSX and let the generated call await it. |
| An unawaited `Promise<…>` prop at a text or attribute sink | Use `{await props.field}` in D1 or D2. The escaped text helper also refuses an untyped thenable with `OE_SERVER_TEXT_THENABLE`. |
| A guard or initializer before a return | Keep the statement synchronous and use D1 or D2 in the selected JSX return. |

For request handling, see [Request-time rendering](../adr/ADR-0169-request-time-rendering-surface.md).

## Executable evidence

- The compiler covers both admitted forms, escaped output, exact diagnostic
  locations, the Promise-prop boundary and the Alpha19 production-transform
  controls. [Compiler execution and diagnostic tests](../../packages/compiler/__tests__/server-component-full-await.test.ts)
  · [Authored typecheck](../../packages/compiler/__tests__/server-component-full-await.typecheck.test.ts)
- Router coverage observes awaited output and rejection through the production
  request handler, SSG, error rendering and 404. Browser entry tests enforce
  server-only graph isolation. [Awaited channel tests](../../packages/router/__tests__/function-page-await-channels.test.ts)
  · [Browser-entry boundary](../../packages/router/__tests__/browser-entry-boundary.test.ts)
  · [Entry graph boundary](../../packages/router/__tests__/entry-graph-boundary.test.ts)
- The escaped text helper rejects a thenable at runtime. [Server text helper](../../packages/element/src/server.ts)
