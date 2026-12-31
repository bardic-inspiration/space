// What a build of the package is: `@bardic-inspiration/space/manifest`. A
// host compares it with the pair it pinned before it starts anything, and
// refuses a build that differs (`docs/package.md`).

import { CORE_COMMIT, FORMAT_VERSION } from '../core.ts';

declare const __SPACE_VERSION__: string;
declare const __SPACE_COMMIT__: string;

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

export const manifest: Manifest = Object.freeze({ version: __SPACE_VERSION__, spaceCommit: __SPACE_COMMIT__, coreCommit: CORE_COMMIT, coreFormat: FORMAT_VERSION });
