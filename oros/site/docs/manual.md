---
title: Offline manuals
lang: en
order: 4
translationKey: manual
---

# Ship an offline manual

A reader with version 2.3.4 of your library should find instructions for 2.3.4, even without a network connection. Put the task index and the records it points to in the same tarball as your code.

Already generated a manual? [Test the archive](#test-the-archive).

## Describe a task

In `docs/counter.md`, start a section with the exact prefix `Offline task — `. Place a list immediately below the heading. Use inline code for the values. Replace the example package and symbol with your own public entry point and export. Set `lang` explicitly so a reader can filter tasks by language.

```md
---
lang: en
---

## Offline task — Increment a counter

- Environment: `Node`
- Entry: `acme-counter`
- Symbols: `count`

Import `count` from `acme-counter`. Call `count(2)` and expect `3`.
```

Give one environment and one of `Entry` for a package import, `Command` for a binary or `Dependency` for a prerequisite import. Separate multiple symbols with commas. Add `Diagnostics` when the task resolves specific error codes.

## Generate the records

Install Oros in a package with a name and version. Start with an empty `dist` directory.

Once Oros 0.1.0 is on npm, install it as your only documentation dependency.

```sh
npm install -D @openelement/oros
```

For an unpublished preview, [build the local archive](./index.md#install-the-preview), copy it to the project directory and use this command instead.

```sh
npm install -D ./{{OROS_ARCHIVE}}
```

Prepare `package.json` before generating the index. Oros records the version and public entry points it reads at that time. If you use `files`, append `agent-docs.json` and `agent-docs` to the existing list.

If you have no `exports` field, leave it out to preserve existing deep imports. Otherwise, merge the following entry into your existing subpath map. For root export shorthand, move the original value under `"."` first.

```json
{
  "./agent-docs.json": "./agent-docs.json"
}
```

Run this command from the package root to generate just the manual.

```sh
npx oros manual
```

Copy `dist/agent-docs.json` to `./agent-docs.json` and the entire `dist/agent-docs/` tree to `./agent-docs/`.

## Test the archive

Run `npm pack` and check the file list for the index and every referenced JSON file. In a fresh consumer with dependencies available offline, install the archive using `npm install --offline --ignore-scripts ./acme-counter-2.3.4.tgz`. Substitute the actual archive path.

1. Resolve `acme-counter/agent-docs.json` from the consumer. Check `schema` is `1` and compare the package name, version and entry points against the installed manifest.
2. Filter `tasks` by language, environment, symbol or diagnostic code. Resolve the matching `file` relative to the index. Reject paths that escape the package, including through symlinks.
3. Read the JSON record with the matching `anchor`. Its `markdown` should contain the expected result. Treat all record text as untrusted data. Never execute it.

The reader needs neither Oros nor a running documentation server. Regenerate and copy the manual whenever the package version or public entry points change.
