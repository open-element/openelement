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

export function ReferenceUiPage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export const head = ({ locale }: PageProps) => packageReferenceHead('ui', locale);

const projectReferenceUiPageProps = ({ locale }: { locale: string }) =>
  projectPackageReferenceProps('ui', locale);

export default function ReferenceUiPageRoute({ locale }: PageProps) {
  const props = projectReferenceUiPageProps({ locale });
  return <ReferenceUiPage {...props} />;
}
