# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Library maintainers writing Markdown, integrating a static documentation site or shipping versioned instructions to developers and agents. Readers work in English and Simplified Chinese.

## Product Purpose

The Oros site uses Oros to teach its own build. A first visit should end with a working local HTML page. A maintainer returning for a release should find the package checks directly.

## Positioning

Oros turns Doc Kit Core sections into static HTML and offline package records. Authors choose either target independently. Installation of a package containing the manual gives readers that exact version’s instructions.

## Operating Context

The build runs in Node.js 22.18 or later from a library root. The website is static and targets https://oros.openelement.org. Examples name the package version a reader should install. Test candidate archives in isolation and verify registry availability separately.

## Brand Commitments

Use “Oros by openElement” and the mark in www/BRAND.md. Keep openElement fonts and theme preferences with the restored Starlight-inspired documentation layout: cool-grey masthead, white reading page, indigo brand and links, rounded 8–12px surfaces, three-column docs and an indigo selected chapter. Ship it on the Oros 0.2.2 Tailwind v4 theme pipeline: `theme.css` imports the built-in Basecoat (Nova) Oros default theme and layers only site-brand overrides from `site.css`, compiled to `oros-theme.css`, with no retired theme runtime, a real 404 page, security/cache headers and social preview metadata. Keep the site independent of the main website runtime, bootstrap theme preference before first paint, preload the webfonts and load search on reader intent.

## Evidence on Hand

The package README, generator and reference declarations, manual target and the 16-page generated site are the authorities for the examples. The pre-0.2.2 build and screenshots are the authority for the restored visual and information architecture. No customer or benchmark claims.

## Product Principles

- Teach through commands with inspectable results.
- Keep the static reading path independent of search and copying.
- Document trust boundaries wherever authors supply code or readers consume files.
- Keep translations paired by task.

## Accessibility & Inclusion

Preserve keyboard access, document order, language labels, readable reflow and navigation without JavaScript.
