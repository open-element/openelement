interface GeneratedPageBoomCardProps {
  title: string;
  note: string;
}

export default function GeneratedPageBoomCard(props: GeneratedPageBoomCardProps) {
  return (
    <main>
      <section part="generated-page-boom">
        <h1 id="generated-page-boom-title">{props.title}</h1>
        <p id="generated-page-boom-note">{props.note}</p>
      </section>
    </main>
  );
}
