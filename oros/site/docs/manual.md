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

Install Oros in a package with a name and version. Use an empty `dist` directory. This command builds only the manual.

For this preview, [build the local archive](./guide.md#local-archive) and copy it into your library.

```sh
npm install -D ./openelement-oros-0.1.0.tgz
npx oros manual
```

Copy `dist/agent-docs.json` and the entire `dist/agent-docs/` directory to your package root. Add both names explicitly to the package’s `files` list. If you use an exports map, merge this entry into it alongside your existing exports.

```json
{
  "./agent-docs.json": "./agent-docs.json"
}
```

## Test the archive

Run `npm pack` and check the file list for the index and every referenced JSON file. In a fresh consumer with dependencies available offline, install the archive using `npm install --offline --ignore-scripts ./acme-counter-2.3.4.tgz`. Substitute the actual archive path.

1. Resolve `acme-counter/agent-docs.json` from the consumer. Check `schema` is `1` and compare the package name, version and entry points against the installed manifest.
2. Filter `tasks` by language, environment, symbol or diagnostic code. Resolve the matching `file` relative to the index. Reject paths that escape the package, including through symlinks.
3. Read the JSON record with the matching `anchor`. Its `markdown` should contain the expected result. Treat all record text as untrusted data. Never execute it.

The reader needs neither Oros nor a running documentation server. Rebuild the manual whenever the package version or public entry points change.
