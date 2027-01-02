import LiveCounter from './live-counter.tsx';

interface LivePageProps {
  xText: string;
  nonceText: string;
}

export default function LivePage(props: LivePageProps) {
  return (
    <main>
      <h1>request-time live</h1>
      <p id="x-value">{props.xText}</p>
      <p id="nonce">{props.nonceText}</p>
      <LiveCounter />
    </main>
  );
}
