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
    size: "clamp(3.25rem, 5.5vw, 6.5rem)"
    weight: 560
    lineHeight: 0.98
    letterSpacing: "-0.02em"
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
site's `site-css.css` and `site-chrome` partials and captured in
`/private/tmp/old-www-shots` — while keeping the Beta 3 architecture:
direct function pages, Oros 0.3.0 content generation, compiled Element
islands, Tailwind v4 + CSS-only Basecoat, and the same production build.

The homepage is the old information architecture in the old visual world:
release chip, two-line display title, install command, glossary and product
window on the first screen; the evidence strip; “From source to browser”;
the two-lane exhibit; proof links; the closing “Build your first app” band.
Documentation uses the three-column reading shell with a grouped chapter
navigation, 47.5rem reading column and “On this page” rail. The 404 is the
outlined 4 / solid 0 / outlined 4 composition.

## Colors and type

One flat ground and one ink per theme. The old world has no decorative
accent colour: the accent is the ink itself, with muted ink for secondary
copy and hairlines for structure. Colour tokens map onto Basecoat semantic
variables (`--background`, `--foreground`, `--muted-foreground`, `--border`,
`--primary`, ...) so document chrome, Basecoat classes, DSD shadow trees and
the Lit lane agree. `preference.js` runs synchronously in `<head>` and writes
the saved choice before first paint; `color-scheme: light dark` and
`light-dark()`-equivalent media fallbacks cover no-JS system preference.

Inter carries reading and display copy; JetBrains Mono carries labels,
captions, metadata and code. The 404 headline is Inter 600 normal at the old
site's `clamp(1.5rem, 3vw, 2.25rem)` size — the old `.serif-line` class was
overridden to the sans stack, so no italic serif is used. CJK uses the same stacks with the
site's native Chinese fallbacks and calmer heading tracking.

## Layout

- Wide chrome container: `min(100% - 2rem, 88rem)`, gutter
  `clamp(1.125rem, 5vw, 6rem)`.
- Header: 72px desktop / 64px mobile, sticky, hairline bottom border; brand
  left, centred section nav, search + language + theme/system + GitHub right;
  native disclosure menu below 900px.
- Homepage hero: two columns at desktop (~0.92fr / 1.08fr), single column
  below 1024px; the product window begins at the same top line as the intro.
- Docs: sidebar `clamp(15rem, 21vw, 19rem)`, reading column up to 47.5rem,
  outline rail `clamp(16rem, 18vw, 22rem)`; outline and navigation collapse
  to native `<details>` below their breakpoints.
- Code blocks keep the old square-ish 8px radius, a 44px caption bar with
  copy and an accessible scroll region.

## Components

Header actions are 40px circles with hairline borders; the search trigger is
a bordered pill with a `⌘K` hint and a plain reference link fallback when no
JavaScript is available. Primary buttons are solid ink with white/ground text;
secondary buttons are white/panel with hairline borders. Panels use hairline
frames rather than shadows. The product window carries the layer strip,
live seat quote, X-Ray tabs and source reader; tabs use `role=tablist`, arrow
keys, Home/End, a visible border/indicator for selection and a keyboard-
reachable panel. The 404 keeps its own self-contained document so Cloudflare
Pages serves it with status 404.

## Motion

Only one authored moment: the old View Transitions stylesheet for document
navigation. Micro-transitions are 150–320ms ease-out on border/background and
transform. Reduced motion is honoured with targeted media queries; the old
global `0.01ms` kill is not restored.

## References

- Old screenshots: `/private/tmp/old-www-shots` (home light/dark/mobile,
  docs, reference, 404).
- Old source: base commit `5cd7dfe06` — `www/app/routes/index/index.tsx`,
  `www/app/layout.tsx`, `www/app/routes/404.tsx`,
  `www/assets/site-chrome*.css`, `www/site-css.css`.
- Current source of truth: `www/beta3/app/styles/{site,docs-prose,oe-tokens}.css`,
  `www/beta3/site-html.ts`, `www/beta3/head.ts`, `www/beta3/components/`.
