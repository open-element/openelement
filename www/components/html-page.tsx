import type { TrustedHtml } from '@openelement/element';

/**
 * The only server component the generated documentation pages render: one
 * trusted-HTML sink. The shell, navigation and sanitized article are assembled
 * by `site-html.ts`; the compiler's server-component list/conditional grammar
 * never has to model the documentation tree.
 */
export default function HtmlPage(props: { body: TrustedHtml }) {
  return <div innerHTML={props.body} trustedHtml />;
}
