---
name: Oros by openElement
description: A Starlight-inspired layout for the bilingual Oros manual.
colors:
  paper: "#ffffff"
  ink: "#191b24"
  prose: "#343743"
  muted: "#585e70"
  code: "#f7f8fc"
  accent: "#3845cf"
  key: "#404fe2"
  line: "#e1e4ed"
typography:
  brand:
    fontSize: "1.44rem"
  narrowBrand:
    fontSize: "1.24rem"
  display:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "2.7rem"
    fontWeight: 660
    lineHeight: 1.12
    letterSpacing: "-0.03em"
  body:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.7
  chapter:
    fontSize: "1.88rem"
  subsection:
    fontSize: "1.35rem"
  lead:
    fontSize: "1.08rem"
  navigation:
    fontSize: "0.9rem"
  attribution:
    fontSize: "0.8rem"
  caption:
    fontSize: "0.75rem"
  mobileTitle:
    fontSize: "2rem"
  mobileChapter:
    fontSize: "1.55rem"
  code:
    fontFamily: "JetBrains Mono Variable, monospace"
    fontSize: "0.875rem"
    lineHeight: 1.65
---

## Overview

Use [Starlight’s documentation](https://starlight.astro.build/getting-started/) as a reference for navigation density, search placement and the reading column. Retain the openElement aperture and family typography. The package owns the layout in oros.css. The site adds fonts, identity and header actions in public/theme.css.

## Colors and type

Reserve indigo for the brand mark, links, focus and active navigation. White and dark ink surfaces separate reading from the cooler masthead and code captions. Keep the reader’s system preference until they make an explicit choice. Inter Variable carries the Latin body with native Chinese fallbacks. Use JetBrains Mono Variable for code. Ship both licenses.

## Layout

Keep the search trigger in the 64px header. The chapter rail occupies 15 to 19rem. Allow the middle column up to 53rem including its gutters. Below 70rem place the outline above the article. Below 50rem use two native disclosures for navigation and a magnifier for search. Narrow examples wrap without changing clipboard text.

## Components

A solid fill marks the selected chapter. A stronger accent marks the active section. Search opens a native modal with chapter shortcuts and lazy section results. Support Control or Command with K, arrow keys, Enter and Escape. The compact example caption identifies the language and carries a copy icon and localized feedback. Without JavaScript, keep all reading and navigation controls available and omit script-only actions.
