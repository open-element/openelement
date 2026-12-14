<p align="center">
  <img src="./www/public/favicon.svg" alt="openElement logo" width="64" height="64" />
</p>

# OpenElement

<p align="center">
  <a href="https://www.bestpractices.dev/projects/16052"><img src="https://www.bestpractices.dev/projects/16052/badge" alt="OpenSSF Best Practices: passing" /></a>
  <img src="https://img.shields.io/npm/v/%40openelement%2Frouter" alt="npm version" />
  <img src="https://badgen.net/npm/dm/%40openelement%2Felement" alt="npm monthly downloads" />
  <img src="https://img.shields.io/badge/license-MIT-blue" alt="license: MIT" />
  <img src="https://img.shields.io/badge/node-%3E%3D24.2-informational" alt="node: >=24.2" />
</p>

English | [简体中文](./README.zh.md)

OpenElement is a TSX framework for sites that serve HTML first and add interaction where people need it. Use it for a documentation site with search, a product page with a price calculator, or a form that sends data to a server.

[Try the live counter](https://openelement.org/#home-live-demo) · [Browse examples](./examples/README.md)

## Start with npm

Use Node.js 24.2 or newer. The project generator installs dependencies for you.

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

Create `app/routes/hello.tsx` in the generated app. This page uses the starter’s counter.

```tsx
import { definePage } from '@openelement/router';

export function HelloPage() {
  return (
    <section>
      <h1>Hello, openElement</h1>
      <my-counter></my-counter>
    </section>
  );
}

export default definePage(HelloPage, { head: { title: 'Hello' } });
```

Open `/hello` at the address printed by the dev server. Click **+** to change the count from 0 to 1. Reload with JavaScript disabled to see the heading and initial count in the HTML.

## From page to deployment

1. **Page.** Router maps the filename to `/hello`. It can render HTML at build time or on request. Remove `<my-counter></my-counter>` and this route needs no client code of its own.
2. **Interaction.** The compiler turns `app/islands/my-counter.tsx` into a Custom Element. The Element runtime connects its buttons to the rendered counter when the browser is idle. Try changing the initial value in `signal(0)`.
3. **Deployment.** Stop the dev server, run `npm run build`, then `npm start`. Only `dist-public/` is for static hosting. Keep `dist/server/` private and run the server for request-time routes such as `/api/ping`. See [deployment options](https://openelement.org/guide/deployment/).

[Build a form](https://openelement.org/guide/tutorial/) · [Changelog](./CHANGELOG.md)

The npm command uses `latest`. Run `npm view @openelement/create dist-tags` to compare versions or `npm create @openelement@alpha my-app` to select the alpha channel.

## Preview the source checkout

This checkout previews `1.0.0-alpha.19` from source. To test local source changes, build the packages from this checkout and install them into a temporary starter app. [Release state](./docs/release/release-state.json)

```sh
pnpm install --frozen-lockfile
export STARTER_SMOKE_WORK_DIR="$(mktemp -d)"
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup
cd "$STARTER_SMOKE_WORK_DIR/my-blog"
pnpm run dev
```

Edit `app/routes/index.tsx` to try the starter's file routing. Stop the dev server, then run `pnpm test`, `pnpm run build`, and `pnpm start` in the generated app. [Starter package](./packages/create/README.md)

[Measure keyed updates in Chromium](./benchmarks/keyed/README.md) with the same browser and workload across revisions. It times synchronous event handling and DOM updates, excluding paint. The [Alpha19 comparison](https://github.com/open-element/openelement/releases/tag/alpha.19) reports separate JFB and e18e measurements.

## Repository

| Directory | What lives here |
| --- | --- |
| [packages](./packages) | [Element runtime](./packages/element), [compiler](./packages/compiler), [protocol contracts](./packages/protocol), [Router](./packages/router), [starter CLI](./packages/create), and [experimental UI](./packages/ui) |
| [tests](./tests) | Cross-package tests, starter smoke and deployment fixtures |
| [tools](./tools) | Repository checks, release packaging and packed consumer tests |
| [docs](./docs/architecture/README.md) | Current architecture and [decisions](./docs/adr/README.md) |
| [www](./www) | Official documentation site and its browser tests |

Read the [website](https://openelement.org) or [contributor guide](./CONTRIBUTING.md). For security reports, follow the [security policy](./SECURITY.md). [MIT license](./LICENSE)
