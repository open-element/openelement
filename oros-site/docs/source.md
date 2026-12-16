---
title: Contributor guide
lang: en
order: 7
translationKey: source
---

# Test an unpublished Oros change

For contributors who need to try a local change in another project. For a new documentation site, follow [Get started](./start.md).

## Pack the source

Follow the [repository setup guide](https://github.com/open-element/openelement/blob/main/CONTRIBUTING.md) to install the workspace dependencies. From the repository root, run

```sh
node oros/scripts/stage.js .
```

Copy `{{OROS_ARCHIVE}}` into a separate test project with its own `package.json`.

## Test the local Oros CLI

Run these commands in the test project.

```sh
npm install -D ./{{OROS_ARCHIVE}}
npx oros --help
```

Check that the CLI lists `build`, `preview` and `manual`. If the project has no docs yet, run `npx oros init` and then `npx oros build`. Open the generated pages with `npx oros preview`. You can also [test a package manual](./manual.md) with this archive.
