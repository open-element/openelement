import { trustedHtml, type TrustedHtml } from '@openelement/element';

export default function TrustedLinkPage() {
  const props: { body: TrustedHtml } = {
    body: trustedHtml(
      `<a href="java&#115;cript&colon;void document.body.append(document.createElement('subpage-other'))">Show the first island</a>`,
    ),
  };
  return <main innerHTML={props.body} trustedHtml></main>;
}
