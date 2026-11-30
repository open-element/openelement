import { Leaf } from '@acme/leaf-kit/leaf';

/** The harness-owned island sidecar (the compiler reads the policy from this statement). */
function defineIslandConfig<T>(config: T): T {
  return config;
}

export const openElement = defineIslandConfig({ root: 'light', ssr: true });

/** The harness app workload's one island root: it composes the PACKAGED component by JSX. */
export default function Root() {
  return (
    <div class='root'>
      <Leaf label='hello' />
    </div>
  );
}
