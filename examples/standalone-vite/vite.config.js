import { element } from '@openelement/compiler/vite';

export default {
  plugins: [
    element({
      generatedElementSite(moduleId) {
        return moduleId === 'counter.tsx' ? { tag: 'proof-counter', root: 'shadow' } : null;
      },
    }),
  ],
};
