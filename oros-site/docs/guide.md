---
title: Pages and navigation
lang: en
order: 2
translationKey: guide
---

# Add a page to the sidebar

Each document becomes a page. Give it a title and a position in the sidebar, then link to it from the home page. You can follow this example in the [starter](./start.md).

## Create a page

Save this as `docs/reset.md`. The starter already has three pages, so use `order: 4` to put this one last.

```md
---
title: Reset
lang: en
order: 4
translationKey: reset
---

# Reset the counter

## Start at zero

Call `count(0)` to begin a new sequence at 1.
```

The file path determines the URL. At the site root, `docs/reset.md` becomes `/reset.html`. You can change the sidebar title without changing the link.

## Link to a section

Add a sentence to `docs/index.md`.

```md
Want to start again? [Start at zero](./reset.md#start-at-zero).
```

Use the source filename in Markdown. Oros rewrites the link to the output page. If the build reports a missing section, check the target heading and copy its anchor from the rendered page. A renamed heading can change that anchor.

## Add a translation

Save this as `docs/zh/reset.md`. Both files use the same `translationKey`. That’s how the language switcher knows to keep you on the reset page.

```md
---
title: 重置
lang: zh
order: 4
translationKey: reset
---

# 重置计数器

## 从零开始

调用 `count(0)`，新一轮计数从 1 开始。
```

Open **Reset**, switch to Chinese and follow the link back to English. The sidebar follows the page language. Each new topic needs its own key.

## Navigate between pages

From the home page, choose **Reset**, then use your browser’s Back button. In browsers with the Navigation API and URLPattern, OpenElement Router keeps the sidebar in place and updates the article, outline and page metadata. Switching languages loads a new document.

Open the link to **Reset** in a new tab. The full article is available even with JavaScript disabled. At build time Doc Kit Core reads the document metadata and OpenElement renders the TSX layout into a separate HTML file for each page.

## Choose a file format

- Use `.md` for headings, links, lists and fenced code. Put HTML examples in code fences.
- Use `.mdoc` for Markdoc tags that you map to elements in the configuration.
- Use `.mdx` for JavaScript expressions and imported components. Only enable it for trusted authors and modules. The build runs their code.

Try the [MDX and Markdoc examples](./reference.md#mdx-and-markdoc), or [enable search and style the site](./customize.md).
