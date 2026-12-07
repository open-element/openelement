/**
 * The class dialect a package's utilities are authored in. One dialect so far:
 * `tailwind4` is the language of every first-party component's class tokens
 * (`bg-primary/14`, `focus-visible:outline-ring`, `size-[38px]`, …), and both
 * providers implement it (Tailwind 4 natively, UnoCSS through its
 * `presetWind4`). The value names the LANGUAGE, not the engine: a component
 * package states the dialect it needs and never names a provider.
 */
export type StyleDialect = 'tailwind4';

/** The dialects the shipped product set uses (validated at declaration). */
export const STYLE_DIALECTS: readonly StyleDialect[] = ['tailwind4'];
