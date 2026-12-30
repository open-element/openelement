/**
 * static-only about route — second route so the fixture is not a single-page
 * edge case. Same in-module function page shape as `index.tsx`.
 */

export default function AboutPage() {
  return (
    <main>
      <h1 id='about-marker'>static-only fixture about</h1>
    </main>
  );
}

export const head = { title: 'static-only fixture — about' };
