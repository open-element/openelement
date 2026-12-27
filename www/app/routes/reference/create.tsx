import type { PageProps } from '@openelement/router';
import '../../site-ui/open-reading-shell.tsx';
import '../../site-ui/open-section-frame.tsx';
import '../../components/open-page-rail.ts';
import '../../components/open-registry-lookup.tsx';
import {
  PackageReferencePage,
  packageReferenceHead,
  projectPackageReferenceProps,
  type PackageReferencePageProps,
} from '../../site-ui/reference-package-page.tsx';

export function ReferenceCreatePage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export const head = ({ locale }: PageProps) => packageReferenceHead('create', locale);

const projectReferenceCreatePageProps = ({ locale }: { locale: string }) =>
  projectPackageReferenceProps('create', locale);

export default function ReferenceCreatePageRoute({ locale }: PageProps) {
  const props = projectReferenceCreatePageProps({ locale });
  return <ReferenceCreatePage {...props} />;
}
