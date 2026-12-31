// The one door to the YAML library for `src/`. Reading a large document holds
// the page up, so each read is counted: the bundled examples open with none
// (`docs/project.md`).

import { parse as read, parseDocument as readDocument } from 'yaml';

export { LineCounter, isMap, isScalar, isSeq, stringify } from 'yaml';
export type { Document, Node, YAMLMap, YAMLSeq } from 'yaml';

/** How many texts have been read as YAML since the page opened. */
export const yamlReads = { count: 0 };

export const parse: typeof read = ((...args: Parameters<typeof read>) => {
  yamlReads.count += 1;
  return read(...args);
}) as typeof read;

export const parseDocument: typeof readDocument = ((...args: Parameters<typeof readDocument>) => {
  yamlReads.count += 1;
  return readDocument(...args);
}) as typeof readDocument;
