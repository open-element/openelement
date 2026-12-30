---
name: Oros by openElement
description: The restored Starlight-inspired Oros documentation site, built with Basecoat (Nova) on the Oros 0.2.2 Tailwind v4 theme pipeline.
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

The site is the reference build of Oros 0.2.2: a static, zero-JS-first
bilingual manual whose visual and information architecture is restored from
the pre-0.2.2 Starlight-inspired Oros site. The reader sees the familiar
Oros: a 64px cool-grey header with “Oros · by openElement”, a rounded indigo
search pill, a white reading page, rounded code samples, and a three-column
documentation grid with a blue selected chapter and an “On this page” outline.

`theme.css` is the single theme entry. Oros 0.2.2 compiles it with Vite and
Tailwind CSS v4 into `oros-theme.css`: `@import "@openelement/oros/theme.css"`
→ `site.css`. **The Oros default theme owns Basecoat Nova as the component and
token base**: `oros/src/theme/theme.css` imports `tailwindcss`,
the Basecoat base layer and the component modules actually used (`button`,
`card`, `kbd`, `alert`, `table`) with a local Nova visual subset
(`oros/src/theme/nova.css`), `tokens.css` (the Oros palette, reading
dimensions and code surface), `shell.css` (layout, header, navigation, mobile
and print), `prose.css` (Markdown, tables, code samples/copy, Pagefind
`--pf-*` variables) and `highlight.css`. Oros-site's `site.css` (~267 lines) keeps only
oros.openelement.org-specific rules: local font faces, the brand mark and
theme control, the home handbook pseudo-element, lazy-search and enhanced
outline refinements, and the 404/footer composition. `decorateHtml` (trusted
build hook in `decorate.js`) adds Basecoat/Tailwind classes to the markup Oros
generates: Basecoat `.btn` for the home CTAs, `.card` for the three home
features (flattened with utilities to the old hairline columns),
`.table-container` + `.table` for Markdown tables, and the
shell/sidebar/outline utility classes. `header.js` and `404.html` carry
Basecoat `.btn`/`.kbd`/`.card` classes directly. No Lit, Basecoat JS or
retired Oros theme runtime ships.

## Colors and type

Oros's default `oros/src/theme/tokens.css` owns one semantic palette, declared
with `light-dark()` so the system preference works without JavaScript;
`data-theme` and `html.dark` lock an explicit choice. Basecoat's tokens are
the public names: `--background`
(paper `#ffffff` / `#111219`), `--foreground` (ink `#191b24` / `#f7f8fc`),
`--muted` (chrome `#f6f7fb` / `#191b25`), `--muted-foreground` (`#585e70` /
`#aeb3c5`), `--secondary` (caption `#edf0f7` / `#222533`), `--input`
(`#7d859c` / `#777e94`, 3:1 text-field border), `--border` (line `#e1e4ed` /
`#303340`), `--primary`
(key `#404fe2` / `#a8b2ff`), `--primary-foreground` (`#ffffff` / `#121631`),
`--accent` (wash `#eef0ff` / `#252a48`), `--accent-foreground` (`#3845cf` /
`#a8b2ff`), `--ring` (`#3845cf` / `#a8b2ff`), `--card` (code surface
`#f7f8fc` / `#181a23`) and `--radius: 0.5rem` (Nova's `rounded-lg`/`md`/`sm`
then land on 8/6/4px). Oros-specific aliases (`--paper`, `--ink`, `--text`,
`--line`, `--chrome`, `--caption`, `--key`, `--on-key`, `--wash`,
`--surface-code`, `--gutter`, `--rail`, `--anchor-offset`) remain for the
prose layer and the Pagefind `--pf-*` map. `--edge` is also defined in
`tokens.css` but is not referenced by the shipped theme; code-sample borders
use Basecoat's `--input`. Indigo is reserved for the brand
mark, links, focus and active navigation; `--accent` is the hover wash while
`--accent-foreground` is the link/outline indigo.

Inter Variable carries the Latin UI and prose, with native Chinese fallbacks;
JetBrains Mono Variable carries code and the language label. Both fonts and
their licenses ship from the site's public directory. Oros `fontPreloads`
emits `rel="preload" as="font" type="font/woff2" crossorigin="anonymous"` for
both files so layout uses them before the first paint; `font-display:
optional` prevents a late swap, and metric-matched local fallbacks (`Inter
Fallback` = Arial with `size-adjust: 107.12%`, `Ascent 90.49%`, `Descent
22.56%`; `JetBrains Mono Fallback` = Courier New with 102%/30%) keep wrapping
stable if the webfonts are unavailable. Basic-Latin-only `unicode-range` on
the metric faces lets arrows keep falling back to system-ui like the old site.
Chinese copy uses a slightly airier line height (`1.82`) and looser tracking
on headings.

## Layout

The header is 64px tall, sticky, background `bg-muted` (chrome), bottom
`border-border` (line), and horizontal padding `clamp(1rem, 5vw, 8rem)` (16px
below 899px, 6px below 480px), all Tailwind utilities applied to the
generated `<header>` by `decorate.js`. Its order is identity (a 32px mark +
14px/800 wordmark, then the 14px “by openElement” publisher), Basecoat ghost
`.btn` controls for theme and source at **44px circles** (`size-11
rounded-full`, icon 16px / 20px), the search pill (368px × 44px, 8px radius,
1px `--input` border, `.btn` + `.kbd` shortcut keys), and the 12px monospace
language link (44px target). Below 800px the publisher is hidden and the
search pill collapses to a 44px icon. The theme button is hidden by CSS until
`data-theme` exists (set by the head script) so it appears on the first paint
instead of popping in at `DOMContentLoaded`.

Documentation uses a three-column grid: chapter rail `var(--rail)`
(clamp 15–19rem), a flexible reading column, and a 16–22rem outline
(`clamp(16rem, 18vw, 22rem)`). The layout, sticky rail/outline (24px padded,
14px text), link states (`aria-[current=page]` / `aria-[current=location]`),
and reading-column utilities are applied to the Oros-generated elements by
`decorate.js`; prose padding is 40px by `var(--gutter)` (clamp 1–3rem) with a
right hairline. Main copy is capped at 75ch. Below 70rem the outline moves
above the article and becomes a sticky native disclosure once the client adds
`.enhanced`; its unlayered `site.css` rule beats the generated
`max-[70rem]:static` utility, while the outline without `.enhanced` stays
static for no-JS readers. `--anchor-offset: 8rem` keeps anchored headings
clear of the 64px header plus the enhanced outline. Below 50rem the layout is
a single column with two native `<details>` disclosures (chapters and
outline) and no JavaScript requirement. The home page is a wide
5fr/4fr hero grid (utilities from `decorate.js`), with the handbook
illustration pseudo-element, Basecoat `.btn` primary “Get started →” and link
“Existing project” CTAs, Node requirement line, and a top-ruled three-column
feature grid whose `<li>`s are Basecoat `.card`s flattened with utilities to
the old hairline columns (no rings/surfaces/numbering).

## Components

Basecoat components are used directly where the site owns or decorates the
markup: header theme/source `.btn` ghost icon controls, the lazy search pill
(`.btn` + `.kbd`), search-help/retry `.btn` link buttons and the
`.search-failure` box with `role="alert"` for the failure state, home `.btn`
default/primary and link-variant CTAs, home
feature `.card`s, Markdown `.table-container` + `.table` (12px cell rhythm
overrides), the 404 `.card` + `.btn` actions, and the footer. **Exceptions
owned by other libraries:** the Pagefind dialog input/buttons are rendered by
Pagefind, so they cannot carry Basecoat `.input`/`.field` classes and are
themed through `--pf-*` variables mapped to the Basecoat/Oros palette; the
Oros code samples keep Oros's documented `.sample`/figcaption structure for
Shiki highlighting, with their caption/copy chrome in the Oros default theme's
`prose.css`.

Search is Pagefind's native modal with the Oros palette mapped onto its
`--pf-*` variables (8px field radius, 12px modal radius, `--wash` hover,
`--key`/`--accent` marks, `--scrim` backdrop). `search: 'lazy'` keeps the
Pagefind component UI off the critical path: the index and the native
`<pagefind-modal-trigger>`/`<pagefind-modal>` markup are built, but the UI
stylesheet and module load on first intent (click, focus, pointer hover, or
Ctrl/Cmd+K). A persistent, same-size, keyboard-focusable
`button.oe-search-lazy` is the only visible search trigger from the first
paint: `site-ui.js` marks the root `data-search-enhanced` before Pagefind
can define, and `site.css` hides the native `<pagefind-modal-trigger>` from
layout, pointer and keyboard focus while it stays in the DOM for Pagefind's
modal utility and shortcut. The button element is never removed or repainted
over, so focus and a press held across the load stay on it; once loaded,
`aria-expanded` and `aria-controls` mirror the Pagefind dialog.

Opening from the pill (click, tap, Enter, or Ctrl/Cmd+K) focuses the pill
before calling Pagefind's `trigger.openModal()`, so the native dialog records
it as the invoker and Pagefind moves focus into the search input. Closing by
Escape, the visible close button, backdrop click or a result link restores
focus to that pill; Pagefind's default close handler would focus its first
native trigger, which is hidden here. Pagefind hides `.pf-modal-close` above
640px, so the Oros default theme (`oros/src/theme/shell.css`) forces the close
button visible at every viewport as the pointer/touch and assistive-technology
alternative to Escape and backdrop dismissal. Pagefind itself owns type-ahead,
Enter, Escape, scroll containment and the focus trap inside the modal.

Chapter links are 8px × 12px padded, 6px radius, 14px; hover is `--wash` with
`--accent` text, and the current page is a solid `--key` pill with `--on-key`
600-weight text. Outline links are 4px × 8px padded; depth-3 entries indent
24px; the active section uses `--accent` 600 weight. Code samples are 8px
rounded, `border-input` (`--input`) bordered blocks on `--surface-code`, with a 44px `--caption`
bar carrying the accent `</>` (or `›_` for terminal) glyph and a 44×40 copy
button with a 16px icon and localized “Copied” / “Copy manually” feedback.
Inline code is 14px on `--chrome` with a 4px radius. Headings carry the `#`
anchor on hover and focus, 28px hit area (44px on touch). Adjacent-page links
are plain accent links with arrows and 44px targets. The home features have
no numbering: a 20px/28px ink heading, a muted paragraph, and accent links.

## Interaction and browser surfaces

Theme preference is captured by `/preference.js`, emitted synchronously in
`<head>` via Oros `headScripts` so a stored light/dark choice paints on the
first frame instead of flashing the system theme. `/site-ui.js`, emitted as a
deferred end-of-body script via Oros `scripts`, owns the theme toggle,
system/storage listeners and lazy search wiring; it mirrors the choice onto
`html.dark` and updates the theme button's `aria-pressed` state, while its
accessible name and title stay constant (`Dark mode` / `深色模式`) so screen
readers announce the state of a toggle instead of a contradictory action
label. Oros `colorScheme: 'light dark'` emits `<meta
name="color-scheme">` before the stylesheets. With no JavaScript,
`:root { color-scheme: light dark }` plus `light-dark()` tokens still give
readers their system theme, and both navigation disclosures work natively.
On phones the Oros default theme emits the tiny same-origin `oros-early.js`
classic head script, which marks `<html>` with `.oros-js` before first paint;
`.oros-js .oros-pages:not(.enhanced) > nav` collapses the chapter list from
the first frame without an inline script. If the client never marks the list
enhanced, the helper removes `.oros-js` after 4 seconds, leaving the native
`<details>` list visible when scripts are blocked or fail; `/site-ui.js`
also marks `.oros-pages` enhanced when it initializes as its own fallback.
This keeps the ~400px article jump that caused the old CLS 0.429 at zero,
including when `oros.js` is delayed 1.5s, and preserves the strict
`script-src 'self'` CSP.

Motion is limited to the skip-link slide and 150ms color/background
transitions; `prefers-reduced-motion: reduce` removes them. Browser surfaces
are themed from the palette: selection is `--on-key` on `--key`, focus-visible
is a 2px `--accent` outline with 2px offset, the caret and accent-color use
`--accent`, scrollbars use a `--muted` thumb on `--chrome` (no forced thin
width), and links use a 4px underline offset with a 2px hover thickness.

## Verification

Checked against the old build and screenshots at 1440, 1024, 768, 390 and
320px in light and dark, plus zh pages and the open/results search dialog:
home/docs computed layout, type and palette match the old site (the only
intentional deltas are the 44px header controls and Basecoat button/border
internals); axe-core reports 0 violations on 9 states; keyboard tests cover
skip link, Ctrl+K, click, Escape, focus return and native mobile disclosures;
the `@openelement/oros-site` build emits 16 pages + `404.html`, `_headers`,
`og-default.png`, `oros-theme.css`, robots, sitemap and Pagefind;
`oros/__tests__/oros-site.test.ts` locks the Basecoat Nova chain, the
Basecoat-decorated markup, preloads, color-scheme/OG/Twitter meta, the 404 and
headers contract, lazy search, head-script bootstrap and the CSS budget.
`oros/__tests__/oros-search.test.ts` checks the persistent-trigger and
visible-close contracts, and `oros/__tests__/oros-lazy-search.test.ts` drives
the built site in real Chromium, Firefox and WebKit at 390 and 1280px through
focus retention while Pagefind loads, first click/tap, a press held across the
load, Ctrl/Cmd+K, Escape/close-button/backdrop focus restoration, the hidden
native trigger and zero layout shift.
Lighthouse 13.9.1 (mobile & desktop, 3 runs each, simulated, gzip) on home /
guide / reference measured the article CLS at 0 and Agentic Browsing at 100.
