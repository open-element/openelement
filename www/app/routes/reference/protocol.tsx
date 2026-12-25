import { definePage } from '@openelement/router';
import '../../site-ui/open-reading-shell.tsx';
import '../../site-ui/open-section-frame.tsx';
import '../../islands/open-page-rail.tsx';
import '../../islands/open-registry-lookup.tsx';
import {
  PackageReferencePage,
  packageReferenceHead,
  projectPackageReferenceProps,
  type PackageReferencePageProps,
} from '../../site-ui/reference-package-page.tsx';

export function ReferenceProtocolPage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export default definePage(ReferenceProtocolPage, {
  head: ({ locale }) => packageReferenceHead('protocol', locale),
  props: ({ locale }) => projectPackageReferenceProps('protocol', locale),
});
