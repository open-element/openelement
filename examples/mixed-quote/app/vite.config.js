import { hash } from 'node:crypto';
import { httpApp } from '@openelement/router/vite/http';

export default {
  plugins: [
    httpApp({
      server: 'quotes.js',
      client: ['client.js', 'native.js', 'lit.js', 'stream-client.js'],
    }),
    {
      name: 'quote-component-revision',
      apply: 'serve',
      enforce: 'pre',
      transform(source, id) {
        if (!/\/(lines|total)\.js$/.test(id)) return;
        // Use the same source before Vite rewrites server and browser imports.
        return source.replace('__QUOTE_REVISION__', hash('sha256', source).slice(0, 18));
      },
    },
  ],
};
