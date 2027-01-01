// The window that lists the keyboard shortcuts.

import { SHORTCUTS, keyLabels } from './shortcuts.mjs';

export function createHelp() {
  const dialog = document.getElementById('help');
  const groups = Map.groupBy(SHORTCUTS, shortcut => shortcut.group);
  document.getElementById('help-keys').innerHTML = [...groups].map(([group, shortcuts]) => `
    <h3>${group}</h3>
    <dl>${shortcuts.map(({ keys, does }) => `<dt>${keysHtml(keys)}</dt><dd>${does}</dd>`).join('')}</dl>
  `).join('');

  // Only the area around the window has the dialog itself as its target.
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  return {
    get isOpen() { return dialog.open; },
    toggle() {
      if (dialog.open) dialog.close();
      else dialog.showModal();
    },
  };
}

// Writes each shortcut on the button that does the same.
export function labelButtons() {
  for (const { action, keys, does } of SHORTCUTS) {
    for (const button of document.querySelectorAll(`button[data-action="${action}"]`)) {
      button.title = `${does} (${keyLabels(keys).join('+')})`;
      button.insertAdjacentHTML('beforeend', `<span class="keys">${keysHtml(keys)}</span>`);
    }
  }
}

const keysHtml = keys => keyLabels(keys).map(key => `<kbd>${key}</kbd>`).join('');
