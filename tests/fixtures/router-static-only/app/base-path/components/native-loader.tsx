import { ref } from '@openelement/element';
// Side-effect imports: evaluating this island chunk defines the opaque native
// element (and bundles its Vite CSS) and defines the nested late island.
import './subpage-native.ts';
import './subpage-late.tsx';

/**
 * Hidden runtime carrier for the `/native` route. It is a live light island so
 * the page's island catalogue loads it; evaluating its chunk registers the
 * opaque `subpage-native` element and the `subpage-late` island used inside
 * the native element's open shadow root.
 */
interface NativeLoaderProps {
  hidden?: boolean;
}

export default function NativeLoader(props: NativeLoaderProps) {
  const marker = ref<HTMLElement>();
  return <span ref={marker} hidden={props.hidden}></span>;
}
