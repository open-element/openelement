/** /third-party-wc route — renders the compiled third-party interop page. */
import PageThirdPartyWc from '../components/page-third-party-wc.tsx';

export const head = {
  title: 'Third-party Web Components interop',
  description: 'Lit, Shoelace, and Material Web Components inside openElement',
};

export default function ThirdPartyWcRoute() {
  return <PageThirdPartyWc />;
}
