// The package's root declaration augments the global DOM and Node types.
// This private subpath declaration describes only the constructor we consume.
declare module 'urlpattern-polyfill/urlpattern' {
  export const URLPattern: new (...args: never[]) => unknown;
}
