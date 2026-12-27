/** Static home page (default renderIntent mode 'static') — prerendered at build time. */
import '../components/page-home.tsx';

export const head = { title: 'ui dogfood fixture — home' };

export default function HomeRoutePage() {
  return <index-page></index-page>;
}
