---
name: Oros by openElement
description: The restored Starlight-inspired Oros documentation site, compiled by the Oros 0.3.0 Tailwind v4 theme pipeline.
colors:
  paper: "#ffffff / #111219"
  ink: "#191b24 / #f7f8fc"
  text: "#343743 / #d9dbe6"
  muted: "#585e70 / #aeb3c5"
  line: "#e1e4ed / #303340"
  chrome: "#f6f7fb / #191b25"
  caption: "#edf0f7 / #222533"
  edge: "#cbd0df / #454a5e"
  accent: "#3845cf / #a8b2ff"
  wash: "#eef0ff / #252a48"
  key: "#404fe2 / #a8b2ff"
  on-key: "#ffffff / #121631"
  code: "#f7f8fc / #181a23"
  brand-mark: "#5046cc / #ada6ff"
radii:
  pill: "9999px"
  sample: "8px"
  nav-item: "6px"
  inline-code: "4px"
typography:
  brand:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 800
    letterSpacing: "-0.045em"
  display:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "clamp(3.75rem, 7vw, 8rem)"
    fontWeight: 700
    lineHeight: 1
    letterSpacing: "-0.05em"
  pageTitle:
    fontSize: "2.25rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  chapter:
    fontSize: "1.875rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  subsection:
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: "1.75rem"
  body:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.625
  navigation:
    fontSize: "0.875rem"
    lineHeight: "1.3125rem"
  caption:
    fontSize: "0.875rem"
    lineHeight: "1.25rem"
  code:
    fontFamily: "JetBrains Mono Variable, mono"
    fontSize: "0.875rem"
    lineHeight: 1.625
  micro:
    fontSize: "0.75rem"
    lineHeight: "1rem"
  kbd:
    fontSize: "11px"
    fontWeight: 500
  subheading:
    fontSize: "1.0625rem"
    lineHeight: "1.5rem"
  headingAnchor:
    fontSize: "1.125rem"
    fontWeight: 500
  homeLede:
    fontSize: "1.5rem"
    lineHeight: 1.625
  mobileChapter:
    fontSize: "1.5rem"
  mobilePageTitle:
    fontSize: "1.875rem"
---

## Overview

The site is the reference build of Oros 0.3.0: a static, zero-JS-first
bilingual manual whose visual and information architecture is restored from
the pre-0.3.0 Starlight-inspired Oros site. The reader sees the familiar
Oros: a 64px cool-grey header with “Oros · by openElement”, a rounded indigo
search pill, a white reading page, rounded code samples, and a three-column
documentation grid with a blue selected chapter and an “On this page” outline.

`theme.css` is the single theme entry. Oros 0.3.0 compiles it with Vite and
Tailwind CSS v4 into `oros-theme.css`. It imports only Tailwind, the site's
prose layer (`docs-prose.css`), the public Oros highlight tokens
(`highlight.css` → `@openelement/oros/highlight.css`) and the palette
(`oe-tokens.css`). Basecoat Sera, Lit and the retired Oros default theme are
not imported: Sera's square editorial components were ~275 KB of CSS and
contradicted the restored visual contract. The Basecoat tokens left in
`oe-tokens.css` are generic compatibility aliases; the site itself reads the
Oros tokens.

## Colors and type

`oe-tokens.css` owns one semantic palette, declared with `light-dark()` so the
system preference works without JavaScript; `data-theme` and `html.dark` lock
an explicit choice. Indigo is reserved for the brand mark, links, focus and
active navigation: `--key` (`#404fe2` / `#a8b2ff`) fills the selected chapter
and the primary pill button, `--accent` (`#3845cf` / `#a8b2ff`) carries links
and active outline entries, and `--wash` (`#eef0ff` / `#252a48`) carries hover
states. `--paper` is the reading surface, `--chrome` the masthead and inline
code surface, `--caption` the code caption, `--edge` code-block and search
borders, and `--line` the hairline rules. `--text` is prose; `--muted` is
navigation, captions and secondary copy.

Inter Variable carries the Latin UI and prose, with native Chinese fallbacks;
JetBrains Mono Variable carries code and the language label. Both fonts and
their licenses ship from the site's public directory. Fonts use
`font-display: optional` so a slow first visit never reflows the article after
paint. Chinese copy uses a slightly airier line height (`1.82`) and looser
tracking on headings.

## Layout

The header is 64px tall, sticky, background `--chrome`, bottom rule
`--line`, and horizontal padding `clamp(1rem, 5vw, 8rem)` (16px below 899px,
6px below 480px). Its order is identity (a 32px mark + 14px/800 wordmark,
then the 14px “by openElement” publisher), theme and source controls (38px
circles), the search pill (368px × 44px, 8px radius, 1px `--edge` border),
and the 12px monospace language link. Below 800px the publisher is hidden and
the search pill collapses to a 44px icon.

Documentation uses a three-column grid: chapter rail `var(--rail)`
(clamp 15–19rem), a flexible reading column, and a 16–22rem outline
(`clamp(16rem, 18vw, 22rem)`). The rail and outline are sticky under the
header, 24px padded, 14px text; the reading column is padded 40px by
`var(--gutter)` (clamp 1–3rem) with a right hairline. Main copy is capped at
75ch. Below 70rem the outline moves above the article and becomes a sticky
native disclosure once enhanced; below 50rem the layout is a single column
with two native `<details>` disclosures (chapters and outline) and no
JavaScript requirement. The home page is a wide 5fr/4fr hero grid with the
handbook illustration, indigo pill CTA, text-link secondary action, Node
requirement line, and a top-ruled three-column feature grid.

## Components

Search is Pagefind's native modal with the Oros palette mapped onto its
`--pf-*` variables (8px field radius, 12px modal radius, `--wash` hover,
`--key`/`--accent` marks, `--scrim` backdrop). `search: 'lazy'` keeps the
Pagefind component UI off the critical path: the index and the native
`<pagefind-modal-trigger>`/`<pagefind-modal>` markup are built, but the UI
stylesheet and module load on first intent (click, focus, pointer hover, or
Ctrl/Cmd+K). Until then a same-size, keyboard-focusable `button.oe-search-lazy`
occupies the pill slot; once the custom element is defined it hides itself and
Pagefind owns focus, type-ahead, Enter, Escape and focus return.

Chapter links are 8px × 12px padded, 6px radius, 14px; hover is `--wash` with
`--accent` text, and the current page is a solid `--key` pill with `--on-key`
600-weight text. Outline links are 4px × 8px padded; depth-3 entries indent
24px; the active section uses `--accent` 600 weight. Code samples are 8px
rounded, `--edge` bordered blocks on `--surface-code`, with a 44px `--caption`
bar carrying the accent `</>` (or `›_` for terminal) glyph and a 44×40 copy
button with a 16px icon and localized “Copied” / “Copy manually” feedback.
Inline code is 14px on `--chrome` with a 4px radius. Headings carry the `#`
anchor on hover and focus, 28px hit area (44px on touch). Adjacent-page links
are plain accent links with arrows and 44px targets. The home features have
no numbering: a 20px/28px ink heading, a muted paragraph, and accent links.

## Interaction and browser surfaces

Theme preference is captured by `/preference.js`, emitted synchronously in
`<head>` via Oros `headScripts` so a stored light/dark choice paints on the
first frame instead of flashing the system theme; the script also mirrors the
choice onto `html.dark` and the theme-toggle label. With no JavaScript,
`:root { color-scheme: light dark }` plus `light-dark()` tokens still give
readers their system theme, and both navigation disclosures work natively.

Motion is limited to the skip-link slide and 150ms color/background
transitions; `prefers-reduced-motion: reduce` removes them. Browser surfaces
are themed from the palette: selection is `--on-key` on `--key`, focus-visible
is a 2px `--accent` outline with 2px offset, the caret and accent-color use
`--accent`, scrollbars use a `--muted` thumb on `--chrome` (no forced thin
width), and links use a 4px underline offset with a 2px hover thickness.

## Verification

Checked against the old build and screenshots at 1440, 1024, 768, 390 and
320px in light and dark, plus zh pages and the open/results search dialog:
computed layout, type and palette values match the old site; axe-core reports
0 violations on home/docs/search states; keyboard tests cover skip link,
Ctrl+K, click, Escape, focus return and native mobile disclosures; the
`@openelement/oros-site` build emits 16 pages, `oros-theme.css`, robots,
sitemap and Pagefind; `oros/__tests__/oros-site.test.ts` locks the head-script
bootstrap, lazy search, theme chain and CSS budget.
