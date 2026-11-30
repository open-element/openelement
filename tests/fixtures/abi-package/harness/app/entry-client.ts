import '@acme/leaf-kit/leaf.css';
import RootElement from './island.tsx';

/**
 * The harness app workload's client entry: it imports the compiled island
 * (which imports the PACKAGED component entry) and the DECLARED stylesheet the
 * package manifest publishes. The client graph therefore contains the package
 * JS and CSS but no library TSX: the package ships compiled modules only.
 */
export { RootElement };
export const tag = 'x-abi-root';
