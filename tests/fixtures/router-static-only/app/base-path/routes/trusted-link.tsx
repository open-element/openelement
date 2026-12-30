import { trustedHtml } from '@openelement/element';
import TrustedLinkBody from '../components/trusted-link-body.tsx';

export default function TrustedLinkPage() {
  const props = {
    body: trustedHtml(
      `<a href="java&#115;cript&colon;void document.body.append(document.createElement('subpage-other'))">Show the first island</a>`,
    ),
  };
  return <TrustedLinkBody {...props} />;
}
