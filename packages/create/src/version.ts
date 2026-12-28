/** The published CLI version, embedded so packed npm installs are self-contained. */
export const CREATE_VERSION = '1.0.0-beta.3';

/** The Oros starter floor; Oros is versioned independently from the framework. */
export const OROS_STARTER_VERSION = '0.2.2';

/**
 * The Tailwind line pinned into the generated starter's devDependencies (the
 * Tailwind-ON single-default scaffold): both `tailwindcss` and
 * `@tailwindcss/vite`, exactly, aligned with the router's own dev pins. The
 * 4.3.x line is the preset's supported line (the v3-lts line is forbidden —
 * see the router's preset-tailwind module).
 */
export const TAILWIND_STARTER_PIN = '4.3.3';
