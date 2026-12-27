/** Static route for the shadow-native Tailwind probe (alpha15 S lane). */
import '../components/page-tailwind-probe.tsx';

export const head = { title: 'ui dogfood fixture — shadow-native tailwind probe' };

export default function TailwindProbeRoutePage() {
  return <tailwind-probe-page></tailwind-probe-page>;
}
