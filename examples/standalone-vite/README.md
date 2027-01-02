# Standalone Vite counter

Copy this directory to a new project and run the following commands with Node.js 22.12+ and npm.

```sh
npm install
npm run build
npm run preview
```

Open the URL printed by Vite and click **Count: 0**. The button should show **Count: 1**.

The component is authored as plain TSX in `counter.tsx`. The `@openelement/element/vite`
plugin derives the `oe-counter` custom-element tag from the file name, compiles the
component into a native Custom Element with Declarative Shadow DOM, and imports it
from `register.js` so the page upgrades the host in place.

## Release status

The packed candidate verifier (`tools/release/verify-beta3-candidate.mjs`) copies
`counter.tsx` and `register.js` outside the workspace, links the packed Element
tarball, runs the real Vite production build and confirms no compiler or TypeScript
code enters the browser bundle. The interactive click walkthrough remains manual
and is not part of the release gate.

## Candidate version

The manifest pins the current source-candidate `@openelement/element` version
(`1.0.0-beta.3`) and imports only the public `@openelement/element/vite` entry;
there is no separate compiler package to install. Until that version is
published, install the packed candidate archive (`openelement-element-<version>.tgz`)
or use the source checkout; after publication `npm install` resolves the pinned
version from npm.
