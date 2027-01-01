// The module `vite.config.ts` makes of the bundled examples.
declare module 'virtual:bundled-examples' {
  export const texts: Record<string, string>;
  export const values: Record<string, unknown>;
  /** Where the site serves each file that isn't text, by its path in the project. */
  export const assets: Record<string, string>;
}
