/**
 * Site-wide structural head entries. Font preloads live in the head
 * convention (not an adapter's dangerouslyHeadFragments) so they are emitted
 * before the document stylesheet and the synchronous preference script.
 */
export default [
  {
    link: {
      rel: 'preload',
      as: 'font',
      type: 'font/woff2',
      crossorigin: 'anonymous',
      href: '/assets/inter.woff2',
    },
  },
  {
    link: {
      rel: 'preload',
      as: 'font',
      type: 'font/woff2',
      crossorigin: 'anonymous',
      href: '/assets/jetbrains-mono.woff2',
    },
  },
  {
    link: {
      rel: 'alternate',
      type: 'application/rss+xml',
      title: 'openElement Blog',
      href: '/blog/rss.xml',
    },
  },
];
