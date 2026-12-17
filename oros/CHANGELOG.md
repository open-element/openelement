# Oros by openElement

## 0.1.3

The default header keeps search and language controls within reach on narrow
screens, even with a long site title. Sites with multiple translations get a
native language menu that works without JavaScript. With JavaScript enabled,
Escape closes the menu and returns focus to its trigger.

## 0.1.2

Oros can now build documentation inside an existing openElement Router
application. Keep your routes, components and Vite configuration. Run
`oros content` to generate content modules or `oros content --check` to
check them without writing. The application build can preload fonts, index
pages for search, generate a sitemap and prepare static output for Pages.
The standalone documentation workflow remains available.

## 0.1.1

Set `cleanCanonicalUrls: true` for hosts that redirect HTML files to clean
URLs. Canonical links, language alternates and the sitemap share the same
paths. Static files keep their original names. Pages now expose descriptions
and support a site icon. Router updates the description on chapter changes.

## 0.1.0

First release candidate for library authors. Generate static HTML, a bilingual
site or offline package records from Doc Kit Core metadata. The site and CLI
share article rendering, navigation, heading IDs and the machine index.
One install provides init, dev, build, preview and manual commands.
Element renders the TSX layout and reference pages. Router enhances chapter
links in supported browsers. Search uses Pagefind's Component UI.
Vite serves development and preview, and compiles the default Tailwind theme
with an optional local CSS entry. The Vite plugin watches content on an existing Router development server.
The reference target renders structured API and diagnostic records.

Requires Node.js 24.2 or later for generation. The HTML target uses Element.
Pagefind search is optional. Static readers need neither dependency.
The CLI supports Markdown, Markdoc and trusted MDX modules with static
component rendering. MDX execution requires explicit opt-in. Configure
localized labels, RTL navigation and canonical sitemaps. See [the package guide](./README.md).
