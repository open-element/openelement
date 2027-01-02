import { onConnect, onPropertyChange, useHost } from '@openelement/element';
import {
  resetAndStopZagCombobox,
  startZagComboboxForRoot,
  zagComboboxSetControlledValue,
  type ZagComboboxHost,
} from './zag-combobox-shared.ts';
import './zag-combobox.css';

interface ZagComboboxLightProps {
  machineId: string;
  controlledValue?: string;
  machineSnapshot?: string;
}

export default function ZagComboboxLight(_props: ZagComboboxLightProps) {
  const host = useHost();
  onConnect(({ host: connectedHost }) => {
    const timer = globalThis.setTimeout(
      () => startZagComboboxForRoot(connectedHost as ZagComboboxHost, 'light'),
      0,
    );
    return () => {
      globalThis.clearTimeout(timer);
      resetAndStopZagCombobox(connectedHost as ZagComboboxHost);
    };
  });
  onPropertyChange('controlledValue', (value) => {
    if (host) {
      zagComboboxSetControlledValue(host as ZagComboboxHost, value == null ? '' : String(value));
    }
  });

  return (
    <div class="zag-combobox-light">
      <div class="zag-combobox" data-part="root">
        <label class="zag-combobox-label" data-part="label">
          Fruit
        </label>
        <div class="zag-combobox-control" data-part="control">
          <input
            class="zag-combobox-input"
            data-part="input"
            type="text"
            name="fruit"
            placeholder="Type or pick a fruit"
            autocomplete="off"
          />
          <button class="zag-combobox-trigger" data-part="trigger" type="button">
            ▾
          </button>
        </div>
        <div class="zag-combobox-positioner" data-part="positioner">
          <ul class="zag-combobox-content" data-part="content">
            <li class="zag-combobox-item" data-part="item" data-value="apple">
              Apple
            </li>
            <li class="zag-combobox-item" data-part="item" data-value="banana">
              Banana
            </li>
            <li class="zag-combobox-item" data-part="item" data-value="cherry" data-disabled="">
              Cherry
            </li>
            <li class="zag-combobox-item" data-part="item" data-value="mango">
              Mango
            </li>
            <li class="zag-combobox-item" data-part="item" data-value="orange">
              Orange
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
