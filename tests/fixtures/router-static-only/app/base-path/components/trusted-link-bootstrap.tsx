import { ref } from '@openelement/element';
// Defines the island that trusted author markup appends after page load.
import './subpage-other.tsx';

/**
 * Hidden runtime carrier for `/trusted-link`: loading this island chunk defines
 * `subpage-other`, so the element appended by the trusted navigation/script
 * URL upgrades immediately.
 */
interface TrustedLinkBootstrapProps {
  hidden?: boolean;
}

export default function TrustedLinkBootstrap(props: TrustedLinkBootstrapProps) {
  const marker = ref<HTMLElement>();
  return <span ref={marker} hidden={props.hidden}></span>;
}
