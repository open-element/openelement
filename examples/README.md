# Examples

Choose a project by what you want to try. Each linked README includes the commands to run it.

- **[Standalone Vite](./standalone-vite/README.md)** embeds one Custom Element in an existing Vite page without Router. Click **Count: 0** and watch it change to **Count: 1**.
- **[Order editor](./order-editor/README.md)** shares pricing logic and currency context across two islands. Change a quantity and submit the native GET form.
- **[Quote](./quote/README.md)** keeps pricing on the server. Compare the script-free read-only page at `/` with the editable form at `/edit`. Try submitting it with JavaScript disabled.

## Run the counter

From the repository root, copy the example outside the workspace. The examples have independent dependencies.

```sh
demo="$(mktemp -d)"
cp -R examples/standalone-vite "$demo/counter"
cd "$demo/counter"
npm install
npm run build
npm run preview
```

Open the URL printed by Vite. Edit [counter.tsx](./standalone-vite/counter.tsx) in your copy and run `npm run dev` for live changes.

## Package versions and checks

Standalone Vite retains its published Alpha18 compatibility pins. Order editor tests the published Alpha19 line and also supports the [candidate installation](./order-editor/README.md#test-the-candidate). Quote requires all six packages built from this checkout. Install its tarballs together so the app resolves one version throughout.

| Example | Release gate | Evidence |
| --- | --- | --- |
| `standalone-vite` | gated | `tools/release/consumer-packaged-element-compile-legs.ts` builds a copy with local tarballs. `tools/release/consumer-packaged-element.ts` tests it in Chromium, Firefox and WebKit. |
| `order-editor` | manual | Run the type check, production build and browser tests against the pinned packages. |
| `quote` | manual | Run the type check, production build and browser tests against local tarballs. |

When changing the [source version](../docs/release/release-state.json), update the six tarball names in [Quote](./quote/README.md). Run `pnpm exec vp run check:examples` at the repository root to verify the table and filenames.
