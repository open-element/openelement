# Working on this openElement app

Use the Node.js version in `.node-version` and the package manager that installed the project. The commands below use npm.

## Read the installed manual first

Run `node -p "require('@openelement/router/agent-docs.json').tasks"` here.
Replace `router` with `element` or `compiler` for component work. Check
`version` in the same index before using an example. Choose the task by
`entry`, `symbols` or `diagnostics`. Resolve its `file` relative to
`require.resolve('@openelement/router/agent-docs.json')` for Router and
read the record with the matching `anchor`. Use the installed README and
declarations if there is no matching task. Repeat after changing the lockfile.

## Make a change

- Start the dev server with `npm run dev`. Put pages and server handlers in `app/routes/`. The shared layout in `app/layout.tsx` wraps every page.
- Keep browser code in `app/islands/`. Declare the hydration strategy with `defineIslandConfig`. Keep `node:*` imports in server code.
- Preserve the static delivery of `/about`. Changes to the shared layout can add JavaScript to every page.
- Edit tokens and Tailwind utilities in `app/styles/theme.css`. For a client-only shadow root, declare a local sheet in `styles` as in `app/islands/live-timer.tsx`.
- Put shared head entries in `app/head.tsx` and framework options in `openelement.config.ts`. Put authored public assets in `public/`.

## Verify

- Run `npm run fmt`, `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Preview with `npm start`.
- Treat `.openElement/`, `dist/` and `dist-public/` as generated output. Check `dist-public/` with `npx oe publish --check` before uploading. Keep `dist/server/` and `dist/publish-manifest.json` private.

[Agent index](https://openelement.org/llms.txt) · [API reference](https://openelement.org/reference/) · [Diagnostics](https://openelement.org/errors/)
