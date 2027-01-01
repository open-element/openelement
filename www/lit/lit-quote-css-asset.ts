import { LIT_QUOTE_CSS } from './quote-widget-css.ts';

function shortDigest(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')
  ).slice(0, 10);
}

const digest = shortDigest(LIT_QUOTE_CSS);

/** The content-addressed public URL of the Lit quote lane stylesheet. */
export const LIT_QUOTE_CSS_URL = `/assets/lit-quote.${digest}.css`;

export { LIT_QUOTE_CSS };
