# Standalone Vite counter

Copy this directory to a new project and run the following commands with Node.js 24 and npm.

```sh
npm install
npm run build
npm run preview
```

Open the URL printed by Vite and click **Count: 0**. The button should show **Count: 1**.

`generatedElementSite` identifies the component by its path relative to the Vite root. If a build from this example cannot resolve `react/jsx-runtime`, check that the callback still matches `counter.tsx`. The tag and root in the callback match the component's `openElement` declaration. `register.js` registers the compiled class under that tag.

## Release status

This example **is** part of the release gate. The packed-release consumer proof
copies this exact directory into a scratch author project and builds it from the
candidate tarballs (`tools/release/consumer-packaged-element-compile-legs.ts`),
then exercises the result in Chromium, Firefox and WebKit
(`tools/release/consumer-packaged-element.ts`). Keep the tree copyable: no
workspace-only imports or local absolute paths. The gate status of every example
is listed in [`../README.md`](../README.md).
