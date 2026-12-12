---
title: 'Theme with tokens'
lede: 'Update the starter’s theme variables and verify links, the counter and the timer in light and dark modes.'
navLabel: 'Theming'
order: 121
section: 'Recipes'
---

## Tokens first

In the starter, links, counter buttons and timer digits share `--color-brand`. Button text uses `--color-brand-ink`. Change these two values together to keep the labels readable.

## The override sheet

Append these rules to `app/styles/theme.css`. The `:root` selector sets the variables in the document. The `:host` selector sets the same values in the component sheet that the server-rendered counter loads. The client-only timer inherits the variables from the document.

```css
:root,
:host {
  --color-brand: #0f766e;
  --color-brand-ink: #ffffff;
}

@media (prefers-color-scheme: dark) {
  :root,
  :host {
    --color-brand: #2dd4bf;
    --color-brand-ink: #042f2e;
  }
}
```

## The checklist

- Open the home page. Check that the guide link, counter buttons and timer digits all use the new color.
- Switch to dark mode and check all three again. Focus the buttons with the keyboard and check text contrast and the focus outline.
- If one component keeps the old color, inspect its host’s computed styles. A value declared on the host overrides the inherited document value.

## See also

- [Styling](/guide/styling) — where page styles live and what crosses a shadow boundary.
- [Design System](/architecture/design-system) — how the documentation site names its roles.
- [Glossary](/guide/glossary) — Custom Element, shadow root, DSD in one place.
