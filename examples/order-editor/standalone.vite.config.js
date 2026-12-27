import { element } from '@openelement/compiler/vite';
export default {
  plugins: [
    element({
      generatedElementSite(id) {
        if (id === 'app/components/order-jsx.jsx') return { tag: 'order-jsx', root: 'shadow' };
        if (id === 'app/components/order-tsx.tsx') return { tag: 'order-tsx', root: 'shadow' };
        return null;
      },
    }),
  ],
};
