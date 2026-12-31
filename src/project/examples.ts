// The bundled examples: core's kit and rulesets, as they come with the
// pinned dependency, and the studio's own example folder. Held in memory;
// this is what opens first, and all another browser than Chromium gets (S4).
// The build has parsed each file, so the page reads none of them as YAML. A
// look's images are files of the site, fetched when the look is shown.

import { assets, texts, values } from 'virtual:bundled-examples';
import { MemoryFiles } from './files.ts';

export const exampleFiles = (): MemoryFiles => new MemoryFiles(texts, 'Examples', values, assets);
