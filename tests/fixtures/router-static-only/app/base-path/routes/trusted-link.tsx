import { trustedHtml } from '@openelement/element';
import TrustedLinkBody from '../components/trusted-link-body.tsx';
import TrustedLinkBootstrap from '../components/trusted-link-bootstrap.tsx';

/**
 * `/trusted-link` proves trusted author markup can append the first
 * `<subpage-other>` host after load; the hidden bootstrap island's chunk
 * defines the element so the appended host upgrades through the normal
 * custom-element upgrade path. The link's `javascript:` target is intentionally authored inside
 * trustedHtml (untrusted markup would reject the URL sink).
 */
export default function TrustedLinkPage() {
  const props = {
    body: trustedHtml(
      `<a href="java&#115;cript&colon;void document.body.append(document.createElement('subpage-other'))">Show the first island</a>`,
    ),
  };
  return (
    <>
      <TrustedLinkBody {...props} />
      <TrustedLinkBootstrap hydrate="load" hidden />
    </>
  );
}
