# openElement starter

Use Node.js 22.12 or newer. If you skipped installation, run the install command printed by the CLI first. Use the same package manager for installs and scripts. The examples below use npm.

```sh
npm run dev
```

Open the URL printed by the dev server. Edit the heading in `app/routes/index.tsx` and save to see the home page update. Then try the counter or [add your first route](https://openelement.org/guide/getting-started/).

## Read help offline

After installation, run `node -p "require('@openelement/router/agent-docs.json').tasks"`.
The local [agent instructions](./AGENTS.md) explain how to open a task for
the version this app uses. The starter consumes package manuals directly.
The separate Oros documentation template uses `oros manual` to **write** one.

## Explore the app

- Open `/` with JavaScript disabled to see the initial count in the HTML. With JavaScript enabled, `app/islands/my-counter.tsx` hydrates on idle.
- Reload with JavaScript enabled to start the timer. `app/islands/live-timer.tsx` mounts in the browser and loads `live-timer.css` into its shadow root.
- Visit `/about` for a page that ships no JavaScript in production. See `app/routes/about.tsx` and the shared `app/layout.tsx`.
- Open `/api/ping` for JSON from `app/routes/api/ping.ts`.
- Follow an unknown path to see `app/routes/404.tsx`.

## Make the home page yours

1. In `app/routes/index.tsx`, replace everything inside the outer `<div>` of `HomePage` with your own static markup. Update `head.title` and `head.description` in the exported `head` object.
2. In `app/islands/`, delete the `.tsx` and `.css` files for both `my-counter` and `live-timer`. Keep the other routes and navigation. The shared layout and About page link to `/api/ping`.

Edit `app/styles/theme.css` for the palette and Tailwind utilities. Shared metadata lives in `app/head.tsx` and `openelement.config.ts`. Configure Vite in `vite.config.ts`.

## Check and preview

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm start
```

`npm test` runs `tests/ping.test.ts`, which imports the ping handler directly. Run `npm run fmt` to format the project.

After removing the demos, select JS in your browser's Network panel and reload `/` and `/about` in the production preview. Neither page should request scripts. An island in the shared layout can load the app-wide claim bootstrap on every page. Client navigation and enhanced forms can also load JavaScript.

The build writes public files to `dist-public/` and the request-time server to `dist/server/`. Run `npx oe publish --check` before uploading public files. See the [deployment guide](https://openelement.org/guide/deployment/).

To create another project, use `npm create @openelement <project-name>`.
