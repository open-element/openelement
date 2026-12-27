import type { TrustedHtml } from '@openelement/element';

/** Server function page child: the one trusted-HTML sink the route composes. */
export default function TrustedLinkBody(props: { body: TrustedHtml }) {
  return <main innerHTML={props.body} trustedHtml></main>;
}
