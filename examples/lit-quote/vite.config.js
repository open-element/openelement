import { hash } from 'node:crypto';
import { httpApp } from '@openelement/router/vite/http';

export default {
  plugins: [
    httpApp({
      server: 'quotes.js',
      prerender: ['/'],
      client: ['client.js', 'print.js'],
      stylesheet: 'styles/quote.css',
    }),
    {
      name: 'quote-editor-revision',
      apply: 'serve',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/editor.js')) return;
        return source.replace('__EDITOR_REVISION__', hash('sha256', source).slice(0, 18));
      },
    },
  ],
};
