import { useContext } from '@openelement/element/lifecycle';
import { ITEM_LABEL } from '../capability-context.ts';

export const openElement = ({
  hydrate: 'only',
  ssr: false,
  root: 'shadow',
});

export default function CapabilityReader() {
  const label = useContext(ITEM_LABEL);
  return <output>{label.value}</output>;
}
