import CapabilityProvider from '../components/capability-provider';
import CapabilityReader from '../components/capability-reader';

export default function OptionalCapabilitiesRoute() {
  return (
    <main>
      <h1>Optional component capabilities</h1>
      <CapabilityProvider>
        <CapabilityReader />
      </CapabilityProvider>
    </main>
  );
}
