import type { OpenElementUserConfig } from '@openelement/router';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from './app/site-ui/i18n.ts';

export const SITE_BUDGET = { islandKB: 84, totalJsKB: 408, pageKB: 400 } as const;

export default {
  dirs: { routes: 'app/routes', islands: 'app/components', components: 'app/components' },
  head: { scripts: [{ src: '/theme-init.js' }] },
  packageIslands: ['@openelement/ui'],
  viewTransition: true,
  tailwind: {
    theme: [
      '@fontsource-variable/inter/wght.css',
      '@fontsource-variable/jetbrains-mono/wght.css',
      '@fontsource/instrument-serif/latin.css',
      '@fontsource/instrument-serif/latin-italic.css',
      './site-css.css',
    ],
  },
  speculation: 'headers',
  build: { manifestBudget: SITE_BUDGET },
  i18n: { locales: [...SITE_LOCALES], defaultLocale: SITE_DEFAULT_LOCALE },
} satisfies OpenElementUserConfig;
