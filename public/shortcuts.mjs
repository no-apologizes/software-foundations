// Every keyboard shortcut. The keys, the buttons' hints and the help window
// all come from this table.
//
// Alt is used because browsers keep most Ctrl keys for themselves. Avoid Alt+D,
// E, F (browser menus), R, Z (graphics driver overlays) and the left and right
// arrows (page history).

export const SHORTCUTS = [
  { group: 'Proof', action: 'step', keys: 'Alt+ArrowDown', does: 'Run the next step' },
  { group: 'Proof', action: 'back', keys: 'Alt+ArrowUp', does: 'Go back a step' },
  { group: 'Proof', action: 'run', keys: 'Ctrl+Enter', does: 'Run to the cursor' },
  { group: 'Proof', action: 'check', keys: 'Alt+Enter', does: 'Check the exercise' },
  { group: 'Proof', action: 'stop', keys: 'Escape', does: 'Stop Rocq while it runs' },
  { group: 'Proof', action: 'done', keys: 'Alt+M', does: 'Mark a written exercise done, or not done' },
  { group: 'Move around', action: 'nextExercise', keys: 'Alt+N', does: 'Next exercise' },
  { group: 'Move around', action: 'previousExercise', keys: 'Alt+P', does: 'Previous exercise' },
  { group: 'Move around', action: 'nextChapter', keys: 'Alt+Shift+N', does: 'Next chapter' },
  { group: 'Move around', action: 'previousChapter', keys: 'Alt+Shift+P', does: 'Previous chapter' },
  { group: 'Move around', action: 'switchPane', keys: 'F6', does: 'Switch between code, book and proof, to scroll with the arrows' },
  { group: 'Show and hide', action: 'sidebar', keys: 'Alt+S', does: 'Chapter list: arrows to move, Enter to open, Escape to leave' },
  { group: 'Show and hide', action: 'panel', keys: 'Alt+G', does: 'Proof panel' },
  { group: 'Show and hide', action: 'help', keys: 'Alt+H', does: 'This list' },
];

// Returns the action for a keydown event, if there is one.
export function actionFor(event) {
  if (event.metaKey) return undefined;
  const modifiers = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(Boolean);
  const keys = [...modifiers, keyName(event)].join('+');
  return SHORTCUTS.find(shortcut => shortcut.keys === keys)?.action;
}

// On a Mac, Alt with a letter types a symbol, so go by the key's position then.
function keyName({ key, code }) {
  const isSymbol = key.length === 1 && !/[a-z]/i.test(key);
  const name = isSymbol && code.startsWith('Key') ? code.slice(3) : key;
  return name.length === 1 ? name.toUpperCase() : name;
}

const LABELS = { ArrowDown: '\u2193', ArrowUp: '\u2191', Escape: 'Esc' };

// The keys as people read them, one string per key: ['Alt', '↓'].
export const keyLabels = keys => keys.split('+').map(key => LABELS[key] ?? key);
