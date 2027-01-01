import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SHORTCUTS, actionFor, keyLabels } from '../public/shortcuts.mjs';

const press = (key, modifiers = {}, code = '') => actionFor({
  key, code, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...modifiers,
});
const alt = { altKey: true };

describe('shortcuts', () => {
  it('uses each key and action once', () => {
    for (const field of ['keys', 'action']) {
      assert.equal(new Set(SHORTCUTS.map(s => s[field])).size, SHORTCUTS.length);
    }
  });

  it('finds the action for a key', () => {
    assert.equal(press('ArrowDown', alt), 'step');
    assert.equal(press('Enter', { ctrlKey: true }), 'run');
    assert.equal(press('n', alt), 'nextExercise');
    assert.equal(press('N', { altKey: true, shiftKey: true }), 'nextChapter');
    assert.equal(press('F6'), 'switchPane');
  });

  it('works with caps lock, and on a Mac where Alt types symbols', () => {
    assert.equal(press('N', alt, 'KeyN'), 'nextExercise');
    assert.equal(press('˜', alt, 'KeyN'), 'nextExercise');
  });

  it('goes by the letter on other keyboard layouts', () => {
    assert.equal(press('n', alt, 'KeyL'), 'nextExercise');
  });

  it('leaves everything else to the editor and the browser', () => {
    for (const [key, modifiers] of [
      ['n'], ['Enter'], ['ArrowDown'], ['n', { ctrlKey: true }], ['n', { altKey: true, ctrlKey: true }],
      ['n', { altKey: true, metaKey: true }], ['ArrowDown', { altKey: true, shiftKey: true }], ['ArrowLeft', alt],
    ]) assert.equal(press(key, modifiers), undefined);
  });

  it('writes keys the way people read them', () => {
    assert.deepEqual(keyLabels('Alt+ArrowDown'), ['Alt', '↓']);
  });
});
