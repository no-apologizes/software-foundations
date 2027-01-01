// Keeps exercise answers on this PC, one JSON file per chapter:
//   { "answers": { "<exercise>": { "<box>": "<text>" } }, "completed": { "<exercise>": true } }

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBrowserStorage } from './browser-import.mjs';

// `book` comes from loadBook; only its chapters and exercises can be saved.
export function createAnswerFiles(dir, book) {
  const pathOf = chapter => join(dir, `${chapter}.json`);

  // An unreadable file throws instead of counting as empty, so the next save
  // cannot wipe it.
  function load(chapter) {
    if (!book.has(chapter)) throw new RangeError(`No chapter called ${chapter}`);
    const path = pathOf(chapter);
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { answers: {}, completed: {} };
  }

  // Renaming is atomic: a crash leaves the old file or the new one, never half.
  function write(path, value) {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(`${path}.tmp`, JSON.stringify(value, null, 2));
    renameSync(`${path}.tmp`, path);
  }

  // `change` is { exercise, part, text } or { exercise, completed }.
  function save(chapter, change) {
    const { exercise, part, text, completed } = change;
    const saved = load(chapter);
    const boxes = book.get(chapter).get(exercise);
    if (!boxes) throw new RangeError(`No exercise called ${exercise}`);

    if (typeof text === 'string') {
      if (!Number.isInteger(part) || !(part in boxes)) throw new RangeError('No such code box');
      (saved.answers[exercise] ??= {})[part] = text;
    } else if (completed === true) {
      saved.completed[exercise] = true;
    } else if (completed === false) {
      delete saved.completed[exercise];
    } else {
      throw new RangeError('Nothing to save');
    }
    write(pathOf(chapter), saved);
  }

  // Takes over what an older version left in a browser. An answer already here
  // stays, unless only the browser's was completed. Everything received is also
  // kept as it came, so the answer that loses is not gone.
  function importBrowserStorage(entries) {
    write(join(dir, 'imported', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`), entries);

    for (const [chapter, incoming] of readBrowserStorage(entries, book)) {
      const saved = load(chapter);
      for (const exercise of new Set([...Object.keys(incoming.answers), ...Object.keys(incoming.completed)])) {
        const isBetter = incoming.completed[exercise] && !saved.completed[exercise];
        if (saved.answers[exercise] && !isBetter) continue;
        if (incoming.answers[exercise]) saved.answers[exercise] = incoming.answers[exercise];
        if (incoming.completed[exercise]) saved.completed[exercise] = true;
      }
      write(pathOf(chapter), saved);
    }
  }

  return { load, save, importBrowserStorage };
}
