import type { PageProps } from '@openelement/router';
import '../../site-ui/open-reading-shell.tsx';
import '../../site-ui/open-section-frame.tsx';
import '../../islands/open-page-rail.ts';
import '../../islands/open-registry-lookup.tsx';
import {
  PackageReferencePage,
  packageReferenceHead,
  projectPackageReferenceProps,
  type PackageReferencePageProps,
} from '../../site-ui/reference-package-page.tsx';

export function ReferenceElementPage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export const head = ({ locale }: PageProps) => packageReferenceHead('element', locale);

const projectReferenceElementPageProps = ({ locale }: { locale: string }) =>
  projectPackageReferenceProps('element', locale);

export default function ReferenceElementPageRoute({ locale }: PageProps) {
  const props = projectReferenceElementPageProps({ locale });
  return <ReferenceElementPage {...props} />;
}
