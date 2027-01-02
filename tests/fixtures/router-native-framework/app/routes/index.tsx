/**
 * / — STATIC home page (default render mode): prerendered at build time.
 *
 * The loader runs ONCE during prerendering, capturing the seed note count into
 * the static artifact. Runtime mutations of the store never reach this page.
 */
import type { PageProps } from '@openelement/router';
import { noteStore } from '../store.ts';

interface HomeData {
  noteCount: number;
}

export const head = {
  title: 'app-flow-native fixture — home',
  canonical: 'https://fixture.example.test/',
};

export function loader(): HomeData {
  return { noteCount: noteStore.count() };
}

export default function HomeRoute({ data }: PageProps<HomeData>) {
  return (
    <main>
      <h1 id='home-marker'>app-flow-native home</h1>
      <p id='build-count'>{`build-count=${data?.noteCount ?? 0}`}</p>
      <p>This page is prerendered; /notes is rendered at request time.</p>
      <a id='notes-link' href='/notes'>
        Notes
      </a>
    </main>
  );
}
