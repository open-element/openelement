---
name: Oros by openElement
description: A Basecoat Sera documentation shell for the bilingual Oros manual.
colors:
  background: "#ffffff / #111219"
  foreground: "#191b24 / #f7f8fc"
  muted-foreground: "#585e70 / #aeb3c5"
  primary: "#404fe2 / #a8b2ff"
  accent: "#eef0ff / #252a48"
  border: "#e1e4ed / #303340"
  card: "#ffffff / #181a23"
typography:
  brand:
    fontSize: "1.0625rem"
  display:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "clamp(4rem, 9vw, 7.25rem)"
    fontWeight: 680
    lineHeight: 0.88
    letterSpacing: "-0.055em"
  heading:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontWeight: 650
    letterSpacing: "-0.035em"
  body:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.75
  chapter:
    fontSize: "1.85rem"
  subsection:
    fontSize: "1.175rem"
  navigation:
    fontSize: "0.8125rem"
  caption:
    fontSize: "0.6875rem"
  code:
    fontFamily: "JetBrains Mono Variable, monospace"
    fontSize: "0.8125rem"
    lineHeight: 1.7
---

## Overview

The site is the reference build of Oros: a 0-JS reading surface for the
bilingual manual, wrapped in one four-file theme chain. `theme.css` imports
Tailwind CSS v4, Basecoat's pure-CSS Sera style, the Oros prose layer,
`@openelement/oros/highlight.css` through a local shim, and the Oros semantic
tokens. No Basecoat JavaScript and no Lit runtime ship with the docs.

Use [Starlight’s documentation](https://starlight.astro.build/getting-started/)
as a reference for navigation density, search placement and the reading column.
Retain the openElement aperture and family typography. Oros owns the semantic
shell classes (`oros-layout`, `oros-pages`, `oros-outline`, `sample`,
`heading-anchor`, `oros-copy`); the site owns the theme and the custom header.

## Colors and type

Basecoat semantic tokens (`--background`, `--foreground`, `--primary`,
`--muted`, `--border`, `--ring`, `--accent`, `--sidebar-*`) are the only color
vocabulary. `oe-tokens.css` maps the Oros palette onto them with `light-dark()`
so the system preference works before JavaScript runs; `preference.js` mirrors
the choice onto `data-theme` and Basecoat’s `html.dark` class. Indigo is
reserved for the brand mark, links, focus and active navigation. White and
dark ink surfaces separate reading from the cooler masthead and sidebar. Inter
Variable carries Latin body copy with native Chinese fallbacks; JetBrains Mono
Variable carries code, captions and micro-labels. Ship both licenses.

## Layout

Keep the search trigger in the 64px header. The chapter rail occupies 15 to
19rem, the reading column up to 53rem including its gutters, and the outline
16rem on wide screens. Below 70rem place the outline above the article. Below
50rem use native disclosures for chapter navigation and search collapses to an
icon. Narrow examples wrap without changing clipboard text.

## Components

The shell is intentionally square and editorial: Sera's zero radius, hairline
rules, uppercase mono captions and numbered home features. A solid primary fill
marks the selected chapter; an accent rule and color mark the active section.
Buttons, badges and compact controls use Basecoat's `.btn` / `.badge` classes
and `data-variant` / `data-size` attributes in `header.js`. Search opens
Pagefind's native modal with token variables mapped onto Basecoat semantics.
The compact example caption identifies the language and carries a copy icon and
localized feedback. Without JavaScript, keep all reading and navigation controls
available and omit script-only actions.
