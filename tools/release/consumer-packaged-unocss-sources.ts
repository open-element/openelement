/**
 * consumer-packaged-unocss-sources.ts — the embedded packed-app sources of the
 * packed-artifact UnoCSS consumer walkthrough
 * (tools/release/consumer-packaged-unocss.ts).
 *
 * The scratch application the leg installs and builds: the ordinary UnoCSS
 * configuration, the token sheet, the router config/vite config, the page, the
 * packed-lab island, the shadow layout (the scenario the two-sheet division
 * exists for), its nested light-root page, the probe card and its authored CSS.
 */

/** The application's `uno.config.ts`: ordinary UnoCSS configuration. */
export const UNO_CONFIG = `import { defineConfig, presetWind4 } from 'unocss';

export default defineConfig({
  presets: [presetWind4()],
  theme: {
    colors: {
      ink: 'var(--probe-ink)',
      paper: 'var(--probe-paper)',
      brand: 'var(--probe-brand)',
    },
  },
  shortcuts: [['probe-card', 'rounded-lg p-3']],
});
`;

/**
 * The token source: plain CSS the adapter includes verbatim, plus one bare-import
 * composition, so the packed leg exercises the resolution step too.
 */
export const TOKENS = `@import 'open-props/style';

:root {
  --probe-ink: var(--gray-12);
  --probe-paper: var(--gray-0);
  --probe-brand: var(--violet-7);
}
`;

export const APP_CONFIG = `import { defineConfig } from '@openelement/router';

export default defineConfig({
  unocss: {
    theme: ['app/styles/tokens.css'],
  },
  // The packed UI package's islands are admitted the way any consumer admits
  // them; nothing here reaches into the package's source.
  packageIslands: ['@openelement/ui'],
  head: {
    title: 'Packed UnoCSS consumer',
    description: 'The out-of-repo UnoCSS qualification app.',
  },
});
`;

export const VITE_CONFIG = `import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
  plugins: [openElement()],
});
`;

/**
 * The page: a light-DOM utility the engine must compile, a declared shortcut,
 * and a shadow-root component whose utilities belong to the COMPONENT sheet.
 */
export const PAGE = `import { definePage } from '@openelement/router';
// The light-root component remains a real generated island in the DOM. The
// server function route owns the page root and composes generated elements by
// tag, as required by the compiler's server-component boundary.
import '../islands/packed-lab.tsx';

export function PackedPage() {
  return <packed-lab></packed-lab>;
}

export default definePage(PackedPage, { head: { title: 'Packed UnoCSS consumer' } });
`;

// One generated element per module. Keep the card and light-root page as
// separate compiler inputs, then let the server page compose both by tag.
export const CARD = `import { defineIslandConfig } from '@openelement/router';

// An island, so the build emits the client chunk that defines it; the browser
// probe verifies its upgrade and computed styles.
export const openElement = defineIslandConfig({
  tag: 'probe-card',
  hydrate: 'load',
  ssr: true,
  root: 'shadow',
  styles: ['./probe-card.css'],
});

export default function ProbeCard() {
  return (
    <div class='probe-card gap-2'>
      <span class='probe-shadow-utility p-4'>shadow utilities</span>
    </div>
  );
}
`;

export const LAB = `import { defineIslandConfig } from '@openelement/router';
// Same registration path: the shadow layout is an intrinsic JSX tag here.
import '../components/probe-shadow-layout.tsx';

export const openElement = defineIslandConfig({
  tag: 'packed-lab',
  root: 'light',
  hydrate: 'load',
  ssr: true,
});

export default function PackedLab() {
  return (
    <div class='packed-lab p-6 bg-paper text-ink'>
      <h1 class='text-2xl font-semibold'>Packed UnoCSS consumer</h1>
      <p class='probe-document-utility mt-3'>document utilities</p>
      <probe-card></probe-card>
      <probe-shadow-layout></probe-shadow-layout>
      <open-button variant='primary'>packed button</open-button>
    </div>
  );
}
`;

/**
 * The shadow layout: a `shadow` component that renders a light-root page
 * INSIDE its own shadow tree (no slot — the child is part of this component's
 * template, so the child's DOM lands in the enclosing shadow). Its shell
 * utility (`p-5` → 20px) must reach this shadow tree, and its DSD template is
 * the delivery that carries the sheets the nested light page consumes.
 */
export const SHADOW_LAYOUT = `import { defineIslandConfig } from '@openelement/router';
// The nested page's module must load for its generated registration to exist
// (the JSX tag is intrinsic; the import is the registration path).
import './probe-nested-page.tsx';

export const openElement = defineIslandConfig({ tag: 'probe-shadow-layout', root: 'shadow' });

export default function ProbeShadowLayout() {
  return (
    <div class='probe-layout-shell p-5'>
      <probe-nested-page></probe-nested-page>
    </div>
  );
}
`;

/**
 * The light-root page the shadow layout contains. Its utility (`p-9` → 36px)
 * and its probe class appear in NO other app source (enforced by
 * {@linkcode assertProbeTokenUniqueness}), so a computed 36px inside the
 * enclosing shadow can only come from a rule delivered there — never from a
 * rule the parent component happened to carry.
 */
export const NESTED_PAGE = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'probe-nested-page', root: 'light' });

export default function ProbeNestedPage() {
  return <div class='probe-nested-utility p-9 bg-paper'>nested light page</div>;
}
`;

export const CARD_CSS = `/* Authored CSS rides the app's own import path: this sheet is bound to
   probe-card's shadow root, so its rule reaches that tree and nothing else. */
.probe-card {
  outline: 1px solid transparent;
}
`;
