import ZagCombobox from './zag-combobox.tsx';
import ZagComboboxLight from './zag-combobox-light.tsx';

interface ComboboxPageProps {
  selectedEcho: string;
}

export default function ComboboxPage(props: ComboboxPageProps) {
  return (
    <main>
      <h1>zag combobox spike</h1>
      <section id="shadow-pair">
        <ZagCombobox machineId="shadow-a" />
        <ZagCombobox machineId="shadow-b" />
      </section>
      <form id="fruit-form" method="post">
        <ZagComboboxLight machineId="light-fruit" />
        <button id="submit-fruit" type="submit">
          Submit fruit
        </button>
      </form>
      <p id="selected-echo">{props.selectedEcho}</p>
      <div id="move-target"></div>
    </main>
  );
}
