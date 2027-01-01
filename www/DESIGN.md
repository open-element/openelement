---
name: openElement official site
description: The pre-Beta-3 site chrome restored on the Beta 3 stack.
colors:
  light:
    ground: "#f7f7f7"
    ink: "#151515"
    inkSoft: "#363636"
    muted: "#595959"
    panel: "#ffffff"
    panelRaised: "#efefef"
    hairline: "rgb(0 0 0 / 0.12)"
    code: "#f4f4f4"
  dark:
    ground: "#0e0e0e"
    ink: "#f2f2f2"
    inkSoft: "#d6d6d6"
    muted: "#a5a5a5"
    panel: "#191919"
    panelRaised: "#232323"
    hairline: "rgb(255 255 255 / 0.14)"
    code: "#121212"
typography:
  body:
    fontFamily: "Inter, Inter Variable, PingFang SC, Microsoft YaHei, system-ui, sans-serif"
    size: "1rem"
    lineHeight: 1.7
  display:
    fontFamily: "Inter, Inter Variable, sans-serif"
    size: "clamp(3.25rem, 6.1vw, 4.75rem)"
    weight: 560
    lineHeight: 0.98
    letterSpacing: "-0.02em"
    zhSize: "clamp(2.75rem, 5.4vw, 4.5rem)"
  heading2:
    size: "1.5rem–1.75rem"
    weight: 650
  mono:
    fontFamily: "JetBrains Mono, JetBrains Mono Variable, ui-monospace, monospace"
    size: "0.75rem"
    letterSpacing: "0.02em"
---

## Overview

The site restores the pre-Beta-3 openElement identity — documented in the old
site's `site-css.css` and `site-chrome` partials — while keeping the Beta 3 architecture:
direct function pages, Oros 0.2.2 content generation, compiled Element
islands, Tailwind v4 + CSS-only Basecoat, and the same production build.

The homepage is the old information architecture in the old visual world:
release chip, two-line display title, install command and product window on
the first screen; the evidence strip; “From source to browser”;
the two-lane exhibit; the “Why openElement” section; the closing “Build your
first app” band. Code excerpts in the product window are pre-highlighted by
Shiki at build time with the shared `.shiki.css-variables` token palette.
Documentation uses the three-column reading shell with a grouped chapter
navigation, 47.5rem reading column and “On this page” rail. The 404 is the
outlined 4 / solid 0 / outlined 4 composition.

## Colors and type

One flat ground and one ink per theme. The old world has no decorative
accent colour: the accent is the ink itself, with muted ink for secondary
copy and hairlines for structure. Colour tokens map onto Basecoat semantic
variables (`--background`, `--foreground`, `--muted-foreground`, `--border`,
`--primary`, ...) so document chrome, Basecoat classes, DSD shadow trees and
the Lit lane agree. The content-hashed `preference.<hash>.js` built from
`www/scripts/preference.js` runs synchronously in `<head>` and writes the saved
choice before first paint; `color-scheme: light dark` and
`light-dark()`-equivalent media fallbacks cover no-JS system preference.

Inter carries reading and display copy; JetBrains Mono carries labels,
captions, metadata, evidence values and code. The 404 headline is Inter 600
normal at `clamp(1.5rem, 3vw, 2.25rem)` — no italic serif is used. CJK uses
the same stacks with the site's native Chinese fallbacks and calmer heading
tracking. Section H2s are `clamp(2rem, 3.4vw, 3.25rem)` at weight 560, docs H1
is `clamp(2rem, 4vw, 2.75rem)` at 600, docs H2 is 30px/600, steps H3 is
20px/560 and the hero description is 18px/1.5. Labels never drop below 12px.

## Layout

- Wide chrome container: `min(78rem, 100% - 2 * gutter)`, gutter
  `clamp(1.125rem, 5vw, 6rem)`.
- Header: 64px at every breakpoint (`--oe-header-h: 4rem`), sticky, hairline
  bottom border; brand left, centred Docs/Blog navigation, and the right-side
  order locale → search → theme controls → GitHub → native mobile menu.
- Homepage hero: two columns at desktop (~0.9fr / 1fr), single column below
  1024px; the product window follows the intro on mobile and sits beside it
  on desktop. The evidence strip, “From source to browser”, the two-lane
  exhibit, proof links and the closing band follow. Concept definitions live
  in the manual glossary (`/docs/`), not in the hero.
- Docs: sidebar `clamp(12.5rem, 18vw, 16.5rem)`, reading column up to 47.5rem,
  outline rail `clamp(12rem, 15vw, 13.5rem)`; the sidebar is one responsive
  `<details open>` DOM (always expanded on desktop, collapsible below 1024px)
  and the rail is a native `<details>` below 1024px. Sidebar groups are Start / Core / Guides /
  Reference / Project; Blog lives in the header and footer, not the docs
  sidebar.
- Error reference: `/errors/` (and `/zh/errors/`) is the single canonical
  anchored troubleshooting guide generated from `www/error-codes.ts`; the old
  `/reference/errors/` URLs 301 there.
- API reference pages are grouped by topic with runnable Beta 4 snippets,
  guide links and localized Chinese descriptions; doc footers carry an
  “Edit this page on GitHub” link and GitHub Discussions links live in the
  footer and Contributing/Docs pages.
- Header nav has only **Docs** (`/docs/`) and **Blog** (`/blog/`), with active
  state spanning the documentation or blog subtree. The footer carries Docs
  (Documentation, Getting Started, API Reference, Error Codes) and Project
  (Blog, Changelog, Contributing, Roadmap) plus © 2026 openElement / MIT.
- Code blocks keep an 8px (`0.5rem`) radius and hairline frame; prose code
  blocks carry a copy button in the top-right strip, and tables, blockquotes
  and inline code share the hairline system.

## Styling architecture (Tailwind v4 + Basecoat)

The old visual world is built on **Tailwind v4 utilities + Basecoat (Nova)**,
not a bespoke component stylesheet:

- `site.css` imports `tailwindcss`, the Basecoat base layer, the component
  structural modules it uses and its local Nova visual subset
  (`app/styles/basecoat-nova.css`); unused Basecoat components are not
  shipped. It keeps only the document base, self-hosted fonts and metric
  fallbacks, state rules (theme icons, mobile menu, X-Ray radio/checkbox
  visibility, source expansion), the search dialog and code-copy control.
- `docs-prose.css` keeps only the generated-article typography and a neutral
  reset for reference markup.
- `oe-tokens.css` maps Basecoat semantic variables (`--background`,
  `--foreground`, `--primary`, `--border`, `--ring`, `--radius`, …) onto the
  old palette and 8px/16px corner language.
- Markup uses Basecoat components: `.btn` (+ `data-variant`/`data-size`) for
  every button, CTA, copy control, theme toggle, GitHub/search trigger and
  menu trigger; `.badge` for the release chip and lane tags; `.card` for the
  product window, evidence cells, lane cards and proof items; `.input` for the
  reference filter and range; `.kbd` for `⌘K`. The X-Ray Inspector controls
  are native `<input type="radio">`/`<input type="checkbox">` pairs styled with
  CSS `:checked`/`:focus-visible` and `sr-only` inputs (no JS island and no
  ARIA tab roles).

The product window carries the layer strip, live seat quote, X-Ray Inspector
and source reader. The Inspector is pure HTML/CSS (0 B JS): four
`name="xray-tab"` radios inside a `<fieldset>` with an `sr-only` `<legend>`
switch the four views with native Tab/Arrow/Space behavior, and a native
checkbox toggles the No-JS Snapshot. Inputs stay `sr-only` (never
`display: none`), the sibling labels carry the active underline, bold weight
and `:focus-visible` outline, and `:has(:checked)` rules swap the visible
panel or snapshot with or without JavaScript. The 404 is a top-level document
with the **same** header/footer builders injected by `build.mjs`, noindex, no
canonical/og:url, and the outlined 4 / solid 0 / outlined 4 composition;
Cloudflare Pages serves it with status 404.

## Motion

Micro-transitions are short ease-out transitions on border, background,
colour and transform. Reduced motion is honoured with targeted media queries;
the old global `0.01ms` kill is not restored.

## References

- Old source: base commit `5cd7dfe06` — `www/app/routes/index/index.tsx`,
  `www/app/layout.tsx`, `www/app/routes/404.tsx`,
  `www/assets/site-chrome*.css`, `www/site-css.css`.
- Current source of truth: `www/app/styles/{site,docs-prose,oe-tokens}.css`,
  `www/site-html.ts`, `www/site-pages.ts`, `www/head.ts`,
  `www/components/`, Basecoat `node_modules/basecoat-css/dist/styles/nova.css`.
