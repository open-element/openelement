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

export function ReferenceCompilerPage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export const head = ({ locale }: PageProps) => packageReferenceHead('compiler', locale);

const projectReferenceCompilerPageProps = ({ locale }: { locale: string }) =>
  projectPackageReferenceProps('compiler', locale);

export default function ReferenceCompilerPageRoute({ locale }: PageProps) {
  const props = projectReferenceCompilerPageProps({ locale });
  return <ReferenceCompilerPage {...props} />;
}
