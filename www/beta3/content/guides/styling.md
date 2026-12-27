---
title: 'Styling and DSD'
---

## Styles

Import CSS through Vite. For Tailwind v4, add the official `@tailwindcss/vite` plugin to the Vite configuration. Light DOM components receive document styles.

## Shadow roots

Set `shadow: true` in `defineElement` to select an open shadow root. The `styles` option accepts resolved stylesheet references. Use CSS custom properties and `::part` for stable styling hooks.

Declarative Shadow DOM can display server-rendered content before JavaScript runs. Shadow form controls that rely on ElementInternals require an upgraded component for form association. Native Light DOM inputs retain native submission without JavaScript.
