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

export function ReferenceProtocolPage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export const head = ({ locale }: PageProps) => packageReferenceHead('protocol', locale);

const projectReferenceProtocolPageProps = ({ locale }: { locale: string }) =>
  projectPackageReferenceProps('protocol', locale);

export default function ReferenceProtocolPageRoute({ locale }: PageProps) {
  const props = projectReferenceProtocolPageProps({ locale });
  return <ReferenceProtocolPage {...props} />;
}
