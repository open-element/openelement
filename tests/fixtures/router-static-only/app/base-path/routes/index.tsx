import SubpageCard from '../components/subpage-card.tsx';
import SubpageNote from '../components/subpage-note.tsx';

/**
 * Base-path home page: a server function page composing two islands. Its own
 * document sheet is declared through `head.stylesheets` under the configured
 * `/sub` prefix (public assets are copied to the deploy root and served below
 * the base).
 */
export default function SubpageHome() {
  return (
    <main class="subpage-shell">
      <h1>base-path fixture</h1>
      <p class="subpage-document">document text</p>
      <SubpageNote />
      <SubpageCard />
    </main>
  );
}

export const head = {
  title: 'base-path fixture',
  stylesheets: ['/sub/assets/subpage-home.css'],
};
