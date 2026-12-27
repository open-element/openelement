/** /third-party-wc route — direct page rendering the compiled page component. */
import '../components/page-third-party-wc.tsx';

export const head = {
  title: 'Third-party Web Components interop',
  description: 'Lit, Shoelace, and Material Web Components inside openElement',
};

export default function ThirdPartyWcRoute() {
  return <third-party-wc></third-party-wc>;
}
