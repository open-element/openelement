# Standalone Vite counter

Copy this directory to a new project and run the following commands with Node.js 24 and npm.

```sh
npm install
npm run build
npm run preview
```

Open the URL printed by Vite and click **Count: 0**. The button should show **Count: 1**.

`generatedElementSite` identifies the component by its path relative to the Vite root. If a build from this example cannot resolve `react/jsx-runtime`, check that the callback still matches `counter.tsx`. The tag and root in the callback match the component's `openElement` declaration. `register.js` registers the compiled class under that tag.
