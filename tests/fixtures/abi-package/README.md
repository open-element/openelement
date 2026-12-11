# Precompiled component package consumer

The fixture compiles and packs `leaf-kit/` with the published
`@openelement/compiler/package` producer. It installs the result and the
framework tarballs with npm into a temporary application outside the checkout.
`app/` uses the stock Router Vite plugin. The runner verifies that the framework
and component dependencies resolve inside that application.

| Coverage | Checks |
| --- | --- |
| Production | Packaged leaf appears in the emitted browser bundle and prerendered HTML. A renamed declared export still builds. |
| Types | The app typechecks against producer-emitted declarations. Wrong prop types and missing declarations are refused. |
| Browser lifecycle | SSR bytes survive claim, updates reuse nodes, disconnected instances retain state, and disposal allows a clean remount. Claim failure leaves the original DOM intact. Light and Shadow DOM styles and boolean host attributes are exercised. |
| Installed package changes | Schema, ABI and runtime mismatches, malformed frozen entries, misplaced server-only imports, a duplicate Element runtime, and missing styles are refused before browser assets or HTML are published. Compatible optional metadata, loop declarations, and stylesheet edits build and publish. |
| Development | The CLI renders the package over HTTP, serves edited modules and styles, refreshes installed manifests, and refuses malformed packages. |

`component-abi:consumer:check` requires Chromium and runs in full CI
qualification and the Windows gate. `component-abi:stock-consumer:check` is the
packed release gate's entry point and requires Chromium, Firefox and WebKit.
Both tasks run the same app and compatibility checks. The runner builds the
candidate documentation and locates the error reported by the missing
stylesheet check. The same app is rebuilt after repairing its stylesheet and
the published CSS is verified. The separate
[historical ABI matrix](../abi-matrix/README.md) installs published and candidate
combinations and verifies cross-version rejection.

## Run

```sh
vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack:dry-run
vp run --no-cache --fail-if-no-match --filter @openelement/tools-repo component-abi:stock-consumer:check
```

The runner verifies tarball freshness, writes JSON evidence and cleans up the
scratch app. Run `node tests/fixtures/abi-package/run-stock-consumer.ts --keep`
to retain the scratch app. Use `--evidence <path>` to set the evidence location.
