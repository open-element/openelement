import { useContext } from '@openelement/element';
import { ITEM_LABEL } from '../capability-context.ts';

export default function CapabilityReader() {
  const label = useContext(ITEM_LABEL);

  return (
    <template shadowrootmode='open'>
      <output>{label.value}</output>
    </template>
  );
}
