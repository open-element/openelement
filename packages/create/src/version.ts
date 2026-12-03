/** The published CLI version, embedded so packed npm installs are self-contained. */
export const CREATE_VERSION = '1.0.0-alpha.18';

/**
 * The Tailwind line pinned into the generated starter's devDependencies (the
 * Tailwind-ON single-default scaffold): both `tailwindcss` and
 * `@tailwindcss/vite`, exactly, aligned with the router's own dev pins. The
 * 4.3.x line is the preset's supported line (the v3-lts line is forbidden —
 * see the router's preset-tailwind module).
 */
export const TAILWIND_STARTER_PIN = '4.3.3';

/**
 * The dev-server pair the generated starter carries in devDependencies: the
 * `@hono/vite-dev-server` peer the router's dev server loads lazily, and the
 * `hono` peer that package declares. They ride devDependencies — a production
 * install (`npm install --omit=dev`) never resolves either — while their
 * ranges stay caret, tracking the router's own optional-peer ranges (the test
 * suite anchors this copy to the shipped template).
 */
export const DEV_SERVER_STARTER_PIN = '^0.25.3';
export const HONO_STARTER_PIN = '^4.13.16';

// The upstream dev server still requires older majors at these two edges.
// Every supported manager applies them at the generated project's root.
export const DEV_SERVER_DEPENDENCY_OVERRIDES = {
  '@hono/node-server': '2.1.6',
  minimatch: '11.0.8',
} as const;
