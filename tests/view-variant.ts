// No shipped D&D rule hides a creature: it declares a `visible` on no kind or
// field. These files give one, so that a creature can be out of another's sight: only its own
// seat sees it. It goes in the module that declares the kind, which knows
// nothing of where anything is.

const PATH = 'rulesets/dnd-5e-2024/modules/core.yaml';
const CREATURE = '\n  creature:\n    agent:\n';

export function hideCreatures(files: Record<string, string>): Record<string, string> {
  const hidden = files[PATH].replace(CREATURE, '\n  creature:\n    visible: "viewer.seat == self.seat"\n    agent:\n');
  if (hidden === files[PATH]) throw new Error('the creature kind has moved');
  return { ...files, [PATH]: hidden };
}
