# Examples

The projects in `examples/` are internal repository reference fixtures, not
standalone npm quickstarts. They are not published to npm and are not
ready-to-run from a bare checkout: copy an example outside the workspace and
install locally built or candidate package tarballs as described in each
README and below. For the primary walkthrough, use the
[documentation](https://openelement.org/) and the `npm create @openelement`
starter.

- **[Standalone Vite](./standalone-vite/README.md)** embeds one Custom Element in an existing Vite page without Router. Click **Count: 0** and watch it change to **Count: 1**.
- **[CloudBase orders](./cloudbase-orders/README.md)** checks a Node container entry, two user sessions and private order notes.
- **[Worker orders](./worker-orders/README.md)** uses native forms, Router and a local Cloudflare Worker to place orders and attach private notes with Supabase.
- **[Order editor](./order-editor/README.md)** shares pricing logic and currency context across two islands. Change a quantity and submit the native GET form.
- **[Mixed quote](./mixed-quote/README.md)** nests a Lit line item inside a Native editor and a Native button inside Lit. Try both registration orders and follow the fallback link with scripts disabled.
- **[Lit quote](./lit-quote/README.md)** renders a Lit form on the server, with optional browser updates. Submit the same form with JavaScript disabled.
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

The counter pins the current candidate `@openelement/element` version. Until that
version is published, install a packed `openelement-element-<version>.tgz`
candidate (see [the standalone README](./standalone-vite/README.md)) or use the
source checkout; after publication `npm install` resolves the pinned version.

## Package versions and checks

Standalone Vite pins the current candidate `@openelement/element` version in its package.json and imports the public `@openelement/element/vite` entry; the compiler capability ships inside Element. Its gate (`packages/compiler/__tests__/standalone-vite-example.test.ts`) copies the example into a scratch project, links the workspace packages in their place, runs its real Vite production build and asserts the emitted HTML and bundle; a browser click against the packed candidate archives remains a manual acceptance step. Order editor and Quote use the [three local candidate packages](./quote/README.md); the other walkthroughs install the subset they need from the same pack run. Install the tarballs together so the app resolves one version throughout.

| Example | Release gate | Evidence |
| --- | --- | --- |
| `standalone-vite` | gated | `packages/compiler/__tests__/standalone-vite-example.test.ts` copies the example to a scratch project with the workspace Element package and its compiler dependency, runs its real Vite production build, and asserts the emitted HTML and bundle. |
| `mixed-quote` | manual | Run the local build and browser walkthrough against the packed candidate archives. |
| `lit-quote` | manual | Run the local build and browser walkthrough against the packed candidate archives. |
| `cloudbase-orders` | manual | Test the built Node handler, container inputs and account boundaries. |
| `worker-orders` | manual | Test PostgreSQL policies and run two accounts through the local Worker. |
| `order-editor` | manual | Run the type check, production build and browser tests against the packed candidate. |
| `quote` | gated | `packages/router/__tests__/quote-example.test.ts` copies the example to a scratch project with workspace packages, runs its real production build, and verifies the script-free `/` HTML, `/edit` DSD island HTML, and 303 PRG form actions. |

[Quote](./quote/README.md) reads the [source version](../docs/release/release-state.json) at install time. Keep the resulting archives together until installation finishes. Run `node tools/repo/check-examples.ts` at the repository root to verify the table and filenames.

## Rehearse an order app dependency upgrade

Both order apps use `@openelement/router/vite/http`. Use Vite 8.1.7 and two builds that export this entry. Keep each Element and Router candidate pair in its own directory. Reusing a tarball path can leave npm installing the previous bytes from its cache.

Start in a disposable copy of your working app after the initial install. Keep the original app, build and configuration intact. Save the files that npm changes and record the inputs you want to preserve. Use `nitro.config.ts` for the Worker or `Dockerfile` for CloudBase.

```sh
config=nitro.config.ts
snapshot=$(mktemp -d)
cp package.json package-lock.json "$snapshot/"
shasum -a 256 package.json package-lock.json > "$snapshot/base.sha256"
shasum -a 256 archives/base/*.tgz > "$snapshot/archives.sha256"
shasum -a 256 orders.js orders.css vite.config.js "$config" > "$snapshot/app.sha256"
```

Put the next pair in a fresh `archives/next/`. Stop on any failed check and review the named paths. Keep local edits to the login form, layout and deployment configuration. No template files need copying.

```sh
shasum -a 256 -c "$snapshot/base.sha256" "$snapshot/archives.sha256" "$snapshot/app.sha256" &&
  npm install --ignore-scripts ./archives/next/*.tgz &&
  shasum -a 256 package.json package-lock.json > "$snapshot/next.sha256" &&
  npm ci --ignore-scripts &&
  npm run build &&
  shasum -a 256 -c "$snapshot/app.sha256"
```

Review the manifest and lockfile changes against the saved copies. Run `node --test check-auth.js check-storage.js` for the Worker or `npm test` for CloudBase. To rehearse recovery, restore the saved pair in a clean copy of the same app with the original archives. Preserve any later edits separately before restoring.

```sh
shasum -a 256 -c "$snapshot/app.sha256" "$snapshot/next.sha256" "$snapshot/archives.sha256" &&
  (cd "$snapshot" && shasum -a 256 -c base.sha256) &&
  cp "$snapshot/package.json" "$snapshot/package-lock.json" . &&
  shasum -a 256 -c "$snapshot/base.sha256" &&
  npm ci --ignore-scripts &&
  npm run build
```

Repeat the app tests and check the customized sign-in page. Restoring dependencies leaves order data, attachment storage and session state untouched. Follow the app's own rollback steps before switching traffic.
