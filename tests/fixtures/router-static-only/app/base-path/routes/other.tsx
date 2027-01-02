import SubpageOther from '../components/subpage-other.tsx';

/** `/other` composes an island through a call site so its catalogue is local. */
export default function OtherPage() {
  return (
    <main>
      <h1>Other route</h1>
      <SubpageOther />
    </main>
  );
}
