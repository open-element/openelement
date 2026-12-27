import { signal } from '@openelement/element';

export const openElement = ({ hydrate: 'only', root: 'shadow' });

export default function SubpageLate() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>Nested {count.value}</button>;
}
