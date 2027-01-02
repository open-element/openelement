import SubpageStyled from '../components/subpage-styled.tsx';

/**
 * `/styled-activation` mounts a shadow island whose helper module imports
 * Vite CSS. The emitted hashed sheet is declared in the document head and its
 * rule styles the host element in the document tree.
 */
export default function StyledActivationPage() {
  return (
    <main>
      <h1>Styled activation</h1>
      <SubpageStyled />
    </main>
  );
}
