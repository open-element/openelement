import DecoupledView from './decoupled-view.tsx';

interface DecoupledPageProps {
  marker: string;
}

export default function DecoupledPage(props: DecoupledPageProps) {
  return (
    <main id="decoupled-page-render">
      <h1>decoupled page</h1>
      <DecoupledView marker={props.marker} />
    </main>
  );
}
