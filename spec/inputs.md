# Bundled inputs and diagnostics

[Release plan #89](https://github.com/bardic-inspiration/space/issues/89)

## Opening the examples

[Space #49](https://github.com/bardic-inspiration/space/issues/49) · `src/project/examples.ts`, `Project.doc` · document in [The project](../docs/project.md).

The build reads each bundled kit, ruleset and Studio YAML file once. The development server produces the same data. Each project path supplies both its original text and its parsed JSON value. A parse error or a value that cannot round-trip with its types and entry order intact fails the build with the path. No generated files need committing.

Opening an unmodified example and switching scenarios make zero YAML parses on the page. The code that actually needs source locations or an editable syntax tree still reads the original text. A shadow, edit or file from disk parses its own text. Undo cannot reuse a value for different text. Documents remain immutable and the hashes equal those from parsing the same files with the same engine.

**Design choice.** Keep both representations because the Files tab, undo and exact line numbers depend on the source. Measure first open of D&D and compressed and uncompressed site size on the same machine. Keep the loading indication while compiling and test parsing on the disk path separately.

## Pointing to a bad menu entry

[Space #54](https://github.com/bardic-inspiration/space/issues/54) · `Project` error placement · update [Where an error is shown](../docs/project.md#where-an-error-is-shown).

A Core issue that identifies a menu and quotes an unknown intent opens the document and line that contributed that entry. Match the complete intent in the active ruleset, modules and extensions against the merged menu. Resolve back through shadows and pattern uses. Use the same location with bundled values or a disk project. Keep Core's original path and message available to consumers.

The Pathfinder module and D&D base menu beside `rally` each lead to their own line. For an ambiguous or unquoted entry, report the menu and the candidate sources without inventing an exact line. The documented no-module fallback remains available when the writer is unknown. Keep the diagnostic sweep, tightening its exceptions only where proven.
