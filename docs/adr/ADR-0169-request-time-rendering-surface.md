# ADR-0169: The request-time rendering surface — server function pages and the `./server` constructor helpers

- Status: ACCEPTED (2026-10-18), AMENDED 2026-11-09, 2026-11-17 and 2026-11-18

## Context

A request-time page can construct an HTML response without registering a
custom element for the route. Like Enhance, Astro and Fresh, this design
keeps server rendering separate from browser interactivity. It uses the
same TSX checks as generated elements and supports declarative shadow DOM.
A page without islands, enhanced forms or other client features can ship
without JavaScript.

## Decision

```tsx
export function Home(props: { heading: string }) {
  return <main><h1>{props.heading}</h1></main>;
}

export default definePage(Home, { head: { title: 'Home' } });
```

`definePage` distinguishes ES classes by their non-writable own `prototype`.
For a server function it returns a `function-page` descriptor whose `render`
is the compiled function. The compiler lowers admitted JSX directly to
HTML constructors and keeps server-only dependencies out of client graphs.

The compiler owns admission and sink checks. `@openelement/element/server`
owns the generated helpers. `__t` escapes text and rejects unresolved
thenables. `__h` applies attribute and URL policy and requires trusted HTML
at the `innerHTML` boundary. `__ssr` renders admitted registered components
and projects slots into light or declarative shadow DOM. These helpers
share serializer policies with the element renderer.

## Full-await amendment

The router's synchronous `renderFunctionPage` requires an immediate result.
Generated page, error, 404 and static rendering use `renderFunctionPageAwaited`
and await the complete HTML string. The compiler admits explicit awaits in
text children and nested server-component props within the supported single
JSX return. Unsupported positions receive a located `OEC9032` diagnostic.
Page routes reject `renderIntent.stream`.

The November amendments define the
[full-await boundary](../architecture/m14-full-await-definition.md).
They make no claim of streaming, deferred output, cancellation or milestone
completion.

## Retirement condition (P5)

If a compiled class page can provide the same behavior at equivalent cost,
retire the function admission bridge, `./server` helpers and `function-page`
descriptor kind together.

## Verification

Exercise nested composition, text and attribute safety, rejected await
positions and all router response channels in the compiler and router
suites. Verify request-time delivery with the
[consumer fixture](../../tests/fixtures/router-request-time).
