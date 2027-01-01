// Reads answers that older versions kept in the browser's localStorage:
//   sf:v2:<chapter>:<exercise>:<box>         text of one code box
//   sf:v2:status:<chapter>:<exercise>        'completed' or 'admitted'
//   sf:unknown:<exercise>                    oldest form, one text per exercise name

import { declaredNames } from './public/sentences.mjs';

// Returns a Map of chapter → { answers, completed }, as stored by answer-files.mjs.
export function readBrowserStorage(entries, book) {
  const found = new Map();
  const chapterOf = (name) => {
    if (!found.has(name)) found.set(name, { answers: {}, completed: {} });
    return found.get(name);
  };
  const boxesOf = (chapter, exercise) => book.get(chapter)?.get(exercise) ?? [];

  const oldest = [];
  for (const [key, value] of Object.entries(entries)) {
    if (typeof value !== 'string') continue;
    const [, status, exercise] = key.match(/^sf:v2:status:([^:]+):(.+)$/) ?? [];
    const answer = key.match(/^sf:v2:([^:]+):(.+):(\d+)$/);
    if (status) {
      if (value === 'completed' && book.get(status)?.has(exercise)) chapterOf(status).completed[exercise] = true;
    } else if (answer && Number(answer[3]) in boxesOf(answer[1], answer[2])) {
      (chapterOf(answer[1]).answers[answer[2]] ??= {})[Number(answer[3])] = value;
    } else if (key.startsWith('sf:unknown:') && value.trim()) {
      oldest.push([key.slice('sf:unknown:'.length), value]);
    }
  }

  // These do not say which chapter or box they came from. Some names appear in
  // two chapters, so the first match gets it.
  for (const [exercise, text] of oldest) {
    for (const chapter of book.keys()) {
      const part = bestMatch(text, boxesOf(chapter, exercise));
      if (part < 0) continue;
      (chapterOf(chapter).answers[exercise] ??= {})[part] ??= text;
      break;
    }
  }
  return found;
}

// The box declaring the most names in common with `text`, or -1.
function bestMatch(text, originals) {
  const names = new Set(declaredNames(text));
  if (names.size === 0) return originals.length === 1 ? 0 : -1;

  const scores = originals.map(o => declaredNames(o).filter(n => names.has(n)).length);
  const best = Math.max(0, ...scores);
  return best > 0 ? scores.indexOf(best) : -1;
}
