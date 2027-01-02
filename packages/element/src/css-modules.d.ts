/** Ambient type for side-effect/eager CSS module imports. */
declare module '*.css' {
  const sheet: string;
  export default sheet;
}
