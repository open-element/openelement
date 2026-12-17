---
status: active
topic: File-size ceilings
summary: Source and test line limits, generated exclusions and guidance for long documents.
---

# File-size policy

[ADR-0189](../adr/ADR-0189-file-size-ceiling.md) applies to every covered
file. A file at its limit passes. One additional line fails. Count physical
lines in the working tree. A final newline adds no extra line.

## Ceilings

| Category | Covered paths | Ceiling |
| --- | --- | --- |
| Handwritten source | `packages/<pkg>/src/`, `apps/`, `oros/`, `tools/`, `www/tools/` — `.ts`/`.tsx`/`.mts`/`.cts`/`.js`/`.jsx`/`.mjs`/`.cjs` | 600 lines |
| Tests | Files with the code extensions above that match `*.test.*` or `*.spec.*`, reside under `__tests__/`, or belong to the `tests/` tree | 1000 lines |

Classify eligible tests before source code.
For example, `tools/repo/check-file-size.test.ts` uses the test limit.
Only two generated prefixes are excluded by `tools/repo/check-file-size.ts`.

- `www/app/data/_generated-` contains generated site data.
- `packages/element/__wtr__/generated/` contains compiled browser fixtures.

## Long documents

Plans, ADRs, guides, articles and blog posts have no line ceiling. Keep
decisions, their evidence and reproduction steps together when that helps
readers. Use descriptive headings, navigation and stable links. Split
documents by subject when separate reading paths help. Continue running
the applicable Markdown, index, link and content checks.

## How to split code

1. Read the callers and tests to identify distinct responsibilities.
2. Move a cohesive responsibility into its own module and update importers
   directly. Keep the export surface and generated output stable.
3. Split tests by behavior and share fixtures in a named helper.
4. Run affected tests and the file-size check. Review any changes in dependency
   direction separately.

## Running the check

```sh
node tools/repo/check-file-size.ts
node tools/repo/check-file-size.ts --report .artifacts/file-size-report.md
```

The root `check` task and the release gate's `boundaries` phase enforce the
same limits. The checker uses `git ls-files --cached --others --exclude-standard -z`
to include tracked paths and non-ignored untracked paths. It fails if Git
cannot list files, a selected file cannot be read, the scan is empty, a file
exceeds its limit or the requested report cannot be written.

The report lists violations, the 40 largest files with their ceilings and
the generated exclusions. Requesting a report preserves the exit status of
the size check.
