// Keeps exercise answers on this PC, one JSON file per chapter:
//   { "answers": { "<exercise>": { "<box>": "<text>" } }, "completed": { "<exercise>": true } }

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readBrowserStorage } from './browser-import.mjs';
import { writeFileSafely } from './safe-write.mjs';

// `book` comes from loadBook; only its chapters and exercises can be saved.
// `onWrite(file)` is called after each write, with the path inside `dir`.
export function createAnswerFiles(dir, book, onWrite = () => {}) {
  const fileOf = chapter => `${chapter}.json`;

  // An unreadable file throws instead of counting as empty, so the next save
  // cannot wipe it.
  function load(chapter) {
    if (!book.has(chapter)) throw new RangeError(`No chapter called ${chapter}`);
    const path = join(dir, fileOf(chapter));
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : { answers: {}, completed: {} };
  }

  function write(file, value) {
    writeFileSafely(join(dir, file), JSON.stringify(value, null, 2));
    onWrite(file);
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
    write(fileOf(chapter), saved);
  }

  // Takes over what an older version left in a browser. An answer already here
  // stays, unless only the browser's was completed. Everything received is also
  // kept as it came, so the answer that loses is not gone.
  function importBrowserStorage(entries) {
    write(join('imported', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`), entries);

    for (const [chapter, incoming] of readBrowserStorage(entries, book)) {
      const saved = load(chapter);
      for (const exercise of new Set([...Object.keys(incoming.answers), ...Object.keys(incoming.completed)])) {
        const isBetter = incoming.completed[exercise] && !saved.completed[exercise];
        if (saved.answers[exercise] && !isBetter) continue;
        if (incoming.answers[exercise]) saved.answers[exercise] = incoming.answers[exercise];
        if (incoming.completed[exercise]) saved.completed[exercise] = true;
      }
      write(fileOf(chapter), saved);
    }
  }

  return { load, save, importBrowserStorage };
}
