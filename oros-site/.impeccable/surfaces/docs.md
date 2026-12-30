# Oros documentation

A bilingual static manual that demonstrates the Oros 0.2.2 generator readers
install. The surface was rebuilt to the pre-0.2.2 Oros site: Starlight-inspired
reading layout on the Oros 0.2.2 Tailwind v4 theme pipeline, with Basecoat
(Nova) as the real component/token base in the Oros default theme,
`decorateHtml` adding Basecoat and Tailwind classes to generated markup, and
only site-brand overrides in `site.css`.

- **Mode:** Read for documentation; the `/` home page is a Persuade entry into
  the manual. Visitor job: run the first local command, then find the right
  chapter or search result without JavaScript.
- **Audience:** maintainers writing Markdown and readers consuming versioned
  manuals offline, in English and Simplified Chinese, on desktop and small
  phones.
- **Proof/content:** the installed Oros package version, working commands,
  reference declarations, the handbook illustration and the existing 0.2.2
  bilingual copy. No customer or benchmark claims.
- **Constraints:** keep `headScripts` first-paint theme bootstrapping,
  `fontPreloads` + metric-matched fallbacks, `colorScheme`/`image`
  metadata, `decorateHtml` for Basecoat-decorated generated markup,
  `search: 'lazy'` Pagefind, native `<details>` navigation, working no-JS
  reading with the external `oros-early.js` first-paint helper and its 4s
  script-failure fallback, the 16-page build with
  robots/sitemap/Pagefind/theme output, a real 404 page and `_headers`
  security/cache rules. Anchor layout must keep CLS at 0 on mobile
  docs/reference (theme toggle visible from first paint, mobile chapters
  collapsed from first paint while `.oros-js` is set and visible when scripts
  fail; the enhanced mobile outline sticks under the header with
  `--anchor-offset: 8rem`). The theme toggle keeps a constant accessible name
  (`Dark mode` / `深色模式`) with `aria-pressed` carrying the current dark
  state.

## Direction contract

THESIS: Bring back the familiar Oros reading site — light-grey masthead, white
page, indigo links, rounded indigo pills and a three-column manual — rather
than Basecoat Sera's square editorial "MANUAL" restyle; the content may keep
its better 0.2.2 wording while the visual and information architecture match
the old site.

OWN-WORLD: Cool-grey `#f6f7fb` chrome over white paper; ink `#191b24` headings,
slate `#343743` prose, muted `#585e70` navigation; indigo `#404fe2` for the
selected chapter and pill CTA, `#3845cf` for links and active outline entries;
8px rounded code samples and search field, 6px rounded navigation rows and copy
buttons, 4px inline code, fully rounded pills; Inter Variable + JetBrains Mono
Variable; light borders `#e1e4ed` and code/input border `#7d859c`; matching dark world
on `#111219` paper and `#191b25` chrome. Basecoat Nova's `--radius: 0.5rem`
and semantic tokens carry these values; `.btn`, `.kbd`, `.card`,
`.table`/`.table-container` are used where markup allows, with Tailwind
utilities for the Oros-generated shell; the search failure box uses
`.search-failure` with `role="alert"` rather than Basecoat `.alert`.

STORY: The reader recognises Oros immediately, sees the Node.js 22.18
requirement and the two ways to start on the first viewport, then reads or
searches the manual with the same header, rail, outline, code captions and copy
affordances the old site used. Search is still reachable from the pill and
Ctrl/Cmd+K, opens Pagefind's native modal with the Oros palette, and is not a
load-time cost until the reader shows intent.

FIRST VIEWPORT: 64px cool-grey header with the indigo aperture mark, bold
"Oros", "by openElement", round theme and GitHub controls, a white 368px
rounded search pill with ⌘K, and 中文; below it a 5fr/4fr hero with the oversized
display "Oros" at left, the 24px mission sentence, the blue pill "Get started →"
plus the indigo "Existing project" text link, the muted Node.js 22.18 note, and
the handbook illustration balancing the right column; a hairline then opens the
three-column feature row.

FORM: Rebuild of the incumbent pre-0.2.2 Oros world; no concept tournament.
seed: none (pinned) — user pinned the old site: "新版 Oros 站点（oros-site）要重建回老版本的视觉与信息架构（内容不必 100% 一致），同时保留 Oros 0.2.2 新栈/主题管线".

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

## Open questions

- Pagefind's own modal hard-codes its 12px modal radius outside the token map;
  the field radius follows `--pf-border-radius: 0.5rem`.
- The old site had no footer; none is added on reading pages. The standalone
  `404.html` has a small old-style footer and a Basecoat `.card`; its footer is
  not part of the reading shell.
- Pagefind renders the search input/dialog itself, so Basecoat `.input`/`.field`
  and component radii cannot be applied to its internals; the palette is mapped
  through `--pf-*` tokens.
- The social preview raster `public/og-default.png` (1200×630) is copied from
  the existing `www/public/brand/og-default.png`; no new raster was
  produced. The handbook and mark remain authored vectors in `public/`.
