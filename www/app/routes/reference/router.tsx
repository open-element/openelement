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

export function ReferenceRouterPage(props: PackageReferencePageProps) {
  return <PackageReferencePage {...props} />;
}

export const head = ({ locale }: PageProps) => packageReferenceHead('router', locale);

const projectReferenceRouterPageProps = ({ locale }: { locale: string }) =>
  projectPackageReferenceProps('router', locale);

export default function ReferenceRouterPageRoute({ locale }: PageProps) {
  const props = projectReferenceRouterPageProps({ locale });
  return <ReferenceRouterPage {...props} />;
}
