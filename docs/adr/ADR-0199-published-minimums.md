# ADR-0199: Publish minimum dependency versions and test mixed installations

- Status: ACCEPTED
- Date: 2026-12-15

Keep a single framework release version across the six source manifests
and the release ledger. Publish dependencies and peers with an inclusive
minimum, including framework edges. Use Hono >=5.0.0 wherever it is
requested. Keep local workspace references, reproducible development
tooling and exact lower-bound fixtures. Oros has its own version.

A fresh npm consumer may resolve a newer provider even on an internal
edge. Exercise those edges with staged later versions in separate projects
and verify the installed versions. Include the HTTP path without Element,
shared compiler and protocol packages and UI static rendering. Test Hono
at its floor and with an open range. These cases cannot prove compatibility
with an arbitrary future major. Review provider changes against earlier
consumer imports before removing internal exports.

An open range on typescript itself can resolve version 7 without the
classic compiler API. Publish the official TypeScript 6 distribution
under the typescript name using an npm alias with a minimum. This keeps
existing imports working and allows newer fixes on that API line.
Oxc is useful for syntax analysis. The current project type queries still
need Program and TypeChecker, and a syntax-only substitution would lose
their semantics. Reconsider when a replacement passes the same installed
consumer, declaration and project checks.
