import { openElement } from '@openelement/router/vite';
export default {
  plugins: [
    ...openElement({
      routesDir: 'app/routes',
      islandsDir: 'app/islands',
      layout: false,
      head: { title: 'Order editor' },
    }),
  ],
};
