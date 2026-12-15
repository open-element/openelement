---
name: Oros by openElement
description: The openElement Docs reading layout for the bilingual Oros manual.
colors:
  paper: "#f7f7f7"
  ink: "#151515"
  prose: "#363636"
  muted: "#595959"
  code: "#f4f4f4"
typography:
  display:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "2.75rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  body:
    fontFamily: "Inter Variable, system-ui, sans-serif"
    fontSize: "1rem"
    lineHeight: 1.7
  chapter:
    fontSize: "1.875rem"
  subsection:
    fontSize: "1.25rem"
  lead:
    fontSize: "1.08rem"
  navigation:
    fontSize: "0.85rem"
  attribution:
    fontSize: "0.8rem"
  caption:
    fontSize: "0.75rem"
  mobileTitle:
    fontSize: "2rem"
  mobileChapter:
    fontSize: "1.5rem"
  code:
    fontFamily: "JetBrains Mono Variable, monospace"
    fontSize: "0.875rem"
    lineHeight: 1.6
---

## Overview

Oros follows the openElement Getting Started page. Use the aperture in www/BRAND.md beside the Oros name. Credit openElement in a quieter link. Keep the build independent of the main site's runtime.

## Colors

Use the openElement site roles from www/site-css.css. In dark mode the page becomes `#0e0e0e`, headings `#f2f2f2`, text `#d6d6d6` and muted labels `#a5a5a5`. Use `#121212` for dark code. The shared highlighter owns token colors. Respect the system setting until a reader chooses a theme.

## Typography

The build copies Inter Variable and JetBrains Mono Variable with their licenses. Inter carries Latin prose and titles. Use native Chinese fallbacks. Use the mono face in code, the central header links and the outline label. Keep desktop chapter titles at 1.875rem and body links underlined.

## Layout

Place the 64px masthead above a centered 1240px frame. At full width the chapter rail occupies 260px and the outline 230px. The article has 64px of space on the left and 46px on the right for a 640px measure.

At 70rem place a disclosure above the article. At 50rem wrap the four chapter links and translation above the article, use a 2rem title and keep the search input full size. At 28rem wrap code while preserving its exact text for copying.

## Components

The selected chapter and current section use a vertical rule plus stronger text. The theme switch offers the next mode by name and icon. Without JavaScript the switch, search input and copy buttons stay hidden. Navigation, translated pages, section links and code remain available.
