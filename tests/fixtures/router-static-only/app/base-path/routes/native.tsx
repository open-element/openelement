import NativeLoader from '../components/native-loader.tsx';

/**
 * `/native` renders the opaque native custom element (defined by a plain TS
 * module) plus a hidden live island whose chunk registers that module and the
 * nested late island.
 */
export default function NativePage() {
  return (
    <main>
      <h1>Native route</h1>
      <subpage-native></subpage-native>
      <NativeLoader hydrate="load" hidden />
    </main>
  );
}
