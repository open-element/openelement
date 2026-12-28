# Product — openElement official site

## Platform

web

## Users

Developers evaluating or adopting openElement: first-time visitors who need to
understand the three-package Beta 3 shape in one screen; returning users who
read the Start, Core and Guides chapters and the generated API reference; and
agents or maintainers who use `/llms.txt` and the repository contracts.

## Product Purpose

The official openElement site is both the product front door and the
documentation. A first visit should explain the browser-native model, prove the
claims with the real compiled islands on the page, and lead to a working
install in two clicks. A documentation visit should make the current chapter,
its sections and the next step obvious without JavaScript.

## Positioning

Built on browser standards: Element compiles TSX into Custom Elements with
Declarative Shadow DOM, Router owns file routing and the WinterCG boundary,
Create scaffolds the app, and Oros 0.3.0 supplies the content pipeline. The
site itself is the proof — the homepage runs the compiled hero and the
two-lane Element/Lit exhibit, while every static page remains readable with
JavaScript disabled.

## Operating Context

The site builds through `www/beta3/build.mjs` and deploys the finalized
`www/dist-public` tree (mirrored to the legacy `www/dist` upload root) to
Cloudflare Pages at https://openelement.org. It is bilingual (English and
Simplified Chinese), static-first, and carries no user accounts or runtime
backend.

## Brand Commitments

The pre-Beta-3 site world is restored faithfully: flat `#f7f7f7` light /
`#0e0e0e` dark canvas, near-black ink, hairline rules, no decorative colour,
the openElement aperture mark, Inter for reading, JetBrains Mono for labels and
code, and Instrument Serif only for the 404 headline. The brand assets live in
`www/beta3/public/brand/`.

## Evidence on Hand

`www/beta3/` source, `www/beta3/oe-site-metrics.json` and `oe-ledger.json` from
the same production build, `www/beta3/tests/`, `www/beta3/e2e/`, and the
repository contracts under `docs/`. No customer claims or benchmark promises
are made on the site.

## Product Principles

- Lead with the real product: measurable build facts replace illustrative
  numbers.
- Keep the reading path independent of JavaScript, search and motion.
- Prefer browser-native HTML, Custom Elements and Declarative Shadow DOM over
  framework glue.
- Treat old-site information architecture as the contract: header, hero and
  product window, evidence strip, three steps, closing band, docs shell and 404.

## Accessibility & Inclusion

Target WCAG 2.2 AA: semantic landmarks, one H1 per page, visible focus,
keyboard-operable tabs, dialog, menus and theme/language controls, live
regions for validation and search status, reduced-motion alternatives, and
readable reflow at 320px and 400% zoom. English and Simplified Chinese are
first-class locales.
