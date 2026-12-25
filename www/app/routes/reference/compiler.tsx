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

export function ReferenceCompilerPage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export default definePage(ReferenceCompilerPage, {
  head: ({ locale }) => packageReferenceHead('compiler', locale),
  props: ({ locale }) => projectPackageReferenceProps('compiler', locale),
});
