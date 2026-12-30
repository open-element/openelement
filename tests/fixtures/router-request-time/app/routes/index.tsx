/** Static home page (default render mode 'static') — prerendered at build time. */
import '../components/page-home.tsx';

export const head = { title: 'request-time fixture — home' };

export default function HomeRoute() {
  return <index-page></index-page>;
}
