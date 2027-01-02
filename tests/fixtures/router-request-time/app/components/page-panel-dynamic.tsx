import ProbePanel from './probe-panel.tsx';

interface PanelDynamicPageProps {
  idText: string;
}

export default function PanelDynamicPage(props: PanelDynamicPageProps) {
  return (
    <main id="panel-dynamic-main">
      <h1>panel dynamic host</h1>
      <p id="panel-dynamic-id">{props.idText}</p>
      <ProbePanel />
    </main>
  );
}
