interface SetHeaderPageProps {
  doneText: string;
  identity: string;
  error: string;
}

export default function SetHeaderPage(props: SetHeaderPageProps) {
  return (
    <main>
      <h1>set-header</h1>
      <p id="done">{props.doneText}</p>
      <p id="identity">{props.identity}</p>
      {props.error
        ? <p id="error" role="alert">{props.error}</p>
        : <span data-error="none"></span>}
      <form method="post">
        <button type="submit">go</button>
      </form>
    </main>
  );
}
