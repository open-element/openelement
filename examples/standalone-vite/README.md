# Standalone Vite counter

Copy this directory to a new project and run the following commands with Node.js 22.12+ and npm.

```sh
npm install
npm run build
npm run preview
```

Open the URL printed by Vite and click **Count: 0**. The button should show **Count: 1**.

`generatedElementSite` identifies the component by its path relative to the Vite root. If a build from this example cannot resolve `react/jsx-runtime`, check that the callback still matches `counter.tsx`. The tag and root in the callback match the component's `openElement` declaration. `register.js` registers the compiled class under that tag.

## Release status

This example is **gated** automatically.
`packages/compiler/__tests__/standalone-vite-example.test.ts` copies this
directory into a temporary project, links the workspace Element package and its
compiler dependency the way an installed project resolves them, runs this
example's real Vite production build, and asserts the emitted `dist/index.html`
and bundle: the compiled `proof-counter` registration, click listener and
reactive `Count:` text, with the Element runtime and compiler output bundled
rather than left as external imports. The click in a real browser against the
packed candidate tarballs remains a manual acceptance check. Keep the tree
copyable: no workspace-only imports or local absolute paths. The gate status of
every example is listed in [`../README.md`](../README.md).

## Candidate version

The manifest pins the current source-candidate `@openelement/element` version
(`1.0.0-beta.3`) and imports only the public `@openelement/element/vite` entry;
there is no separate compiler package to install. Until that version is
published, install the packed candidate archive (`openelement-element-<version>.tgz`)
or use the source checkout; after publication `npm install` resolves the pinned
version from npm.
