// The module `vite.config.ts` makes of the bundled examples.
declare module 'virtual:bundled-examples' {
  export const texts: Record<string, string>;
  export const values: Record<string, unknown>;
}
