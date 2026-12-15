# ADR-0194: Oros by openElement as an independent build product

- Status: ACCEPTED
- Date: 2026-12-15

Library authors need HTML and package-local records from the same Doc Kit
metadata. The browser can display static HTML and consumers can read JSON.
Neither needs the author's parser. Like Doc Kit's JSON target, both Oros
targets consume Core sections at build time. Unlike a site-only generator,
the manual must work without Element, Router or a website.

Keep Oros in its own top-level pnpm workspace. Its manifest owns its
independent version, files and generator subpaths. Register it separately
from the six framework packages in the release roster. A matching version
never opts it into framework stamps or publication. Validate its dependency
edges alongside the framework and keep Core an author-side peer.

Oros owns page identity and the projection into HTML and manual records.
Reject unsupported raw HTML and unsafe link protocols before emitting.
Manual records are untrusted reference data. The consuming project retains
authority over actions. The initial package is experimental. Website
migration, release qualification and publication remain separate gates.
