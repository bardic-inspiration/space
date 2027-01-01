// What a build of the package is: `@bardic-inspiration/space/manifest`. A
// host compares it with the pair it pinned before it starts anything, and
// refuses a build that differs (`docs/package.md`).
//
// It imports nothing, so a page can read it before it loads the engine and
// carries none of core for it. Its values are written in as the package is
// built (`dev/pack-space.mjs`), from where the engine has them.

declare const __SPACE_VERSION__: string;
declare const __SPACE_COMMIT__: string;
declare const __CORE_COMMIT__: string;
declare const __CORE_FORMAT__: number;

export interface Manifest {
  /** The package's version. */
  version: string;
  /** The full Space commit the package was built from. */
  spaceCommit: string;
  /** The full core commit it bundles. */
  coreCommit: string;
  /** The format of the documents that core reads. */
  coreFormat: number;
}

export const manifest: Manifest = Object.freeze({ version: __SPACE_VERSION__, spaceCommit: __SPACE_COMMIT__, coreCommit: __CORE_COMMIT__, coreFormat: __CORE_FORMAT__ });
