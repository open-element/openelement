# Browser conformance tests

The Element browser conformance suite runs under **vitest browser
mode** — the `element-browser` project in the root `vitest.config.ts` —
driven by the `browser:*` tasks in `packages/element/package.json`:

```sh
pnpm --dir packages/element run browser:test        # PR layer: Chromium only
pnpm --dir packages/element run browser:gate:full   # release train: all three engines
```

Use `OE_BROWSER_MATRIX` to select chromium (default), firefox, webkit or full.
Unknown values fail before test discovery. The suite covers rendering,
events, forms, shadow DOM, hydration and instance isolation.

## Dependencies

The tests import assertions and hooks from the workspace Vitest installation.
The interop test mounts a real LitElement from Element's Lit dev dependency.
Playwright uses the shared browser cache.

## Compile path

Tests import TSX fixtures and UI components directly. The Element Vite plugin
uses the filename as the tag, with `oe-program-counter` for the counter.
Package exports resolve the runtime. UI helpers and stylesheet links resolve
relative to the original modules. The client sheet adapter in
`vitest.config.ts` supplies the cross-realm StyleSheet used by the browser.

The generated element class is exported as `<Component>Element` plus the
module default (`export { __oe<Component>Element as <Component>Element }`), so
a suite registers `Module.default` or the `<Component>Element` named export —
the tag is the fixture's site fact, not an export name.

## Platform notes (engine truths, still pinned by the tests)

- `requestSubmit(FACE host)` throws a `TypeError` in all three engines; the
  message text diverges (Chromium/WebKit: "The specified element is not a
  submit button."; Firefox: "HTMLFormElement.requestSubmit: The submitter is
  not a submit button."). A FACE is not accepted as a native submit button.
- **Submitter IDL missing-value defaults**: `form.action`/`button.formAction`
  read the document URL when the attribute is absent (#576), but
  `button.formMethod`/`formEnctype` return `''` — identical across engines.
- **Enter implicit submission** (trusted key events via `userEvent.keyboard`;
  synthetic untrusted events do not trigger it) picks the default submitter =
  the FIRST submit button in tree order; its name/value lands in FormData.
- **Popover toggle events coalesce per spec**: state flips separated by less
  than a task dispatch emit no toggle event. Overlay tests settle each
  transition (state AND its toggle event) before the next action.
- **open-dropdown focus-restore race (fixed)**: `watchFocusReturn` used to
  reset `popoverHadFocus` in the queued 'open' toggle handler, silently
  losing focus-return. The capture/reset is anchored at the SYNCHRONOUS
  'beforetoggle' point (`packages/ui/src/open-dropdown.tsx`); two regression
  tests in `tests/overlay-contract.test.js` pin both racy orderings.
- `event.composedPath()` returns `[]` after dispatch ends; the path must be
  captured inside the listener.
- A FACE host does **not** expose `validity`/`checkValidity()`; `:invalid`
  matching and form-level `checkValidity()` work. The form test asserts
  through platform-observable channels only.
- The FACE restoration-reason channel (`formStateRestoreCallback`) is
  unimplemented in `open-input`/`wtr-field`; test it once a component
  implements it.
