import { openElement } from '@openelement/router/vite';
export default {
  plugins: [
    ...openElement({
      routesDir: 'app/routes',
      islandsDir: 'app/components',
      layout: false,
      head: { title: 'Order editor' },
    }),
  ],
};
