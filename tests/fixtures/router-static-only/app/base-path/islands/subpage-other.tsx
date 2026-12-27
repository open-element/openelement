import { signal } from '@openelement/element';

export const openElement = ({ root: 'shadow' });

export default function SubpageOther() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>Other {count.value}</button>;
}
