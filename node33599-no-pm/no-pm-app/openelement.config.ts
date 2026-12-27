import { defineConfig } from '@openelement/router';

export default defineConfig({
  tailwind: { theme: ['app/styles/theme.css'] },
  head: {
    title: 'openElement starter',
    description: 'Start with a prerendered page and add interactivity with islands.',
    favicon: '/openelement-mark.svg',
  },
});
