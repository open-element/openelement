import { element } from '@openelement/element/vite';

export default {
  plugins: [
    element({
      generatedElementSite(moduleId) {
        return moduleId === 'counter.tsx' ? { tag: 'proof-counter', root: 'shadow' } : null;
      },
    }),
  ],
};
