// Loads the parsed chapters for the server, which needs to know the exercises.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codeParts, mergeBlocks } from './public/chapter-doc.mjs';

// Map of chapter name → Map of exercise name → starting text of each code box,
// in the order of the book.
export function loadBook(dir) {
  const read = file => JSON.parse(readFileSync(join(dir, file), 'utf8'));
  return new Map(read('_index.json').chapters.map(({ name, file }) => {
    const exercises = mergeBlocks(read(file).blocks).filter(b => b.type === 'exercise');
    return [name, new Map(exercises.map(e => [e.name, codeParts(e)]))];
  }));
}
