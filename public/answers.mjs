// Saves exercise answers and completion status in localStorage.
//
// Each code box has its own slot: chapter + exercise + position in the exercise.
// Older versions used one slot per exercise name for the whole book
// (`sf:unknown:<exercise>`). Those keys are copied on first use and never
// deleted, so they remain as a backup.

import { declaredNames } from './sentences.mjs';

export function createAnswerStore(storage, chapter) {
  const answerKey = (exercise, part) => `sf:v2:${chapter}:${exercise}:${part}`;
  const statusKey = (exercise) => `sf:v2:status:${chapter}:${exercise}`;

  function read(key) {
    try { return storage.getItem(key); } catch { return null; }
  }

  // Returns false when the browser refuses (storage full or disabled).
  function write(key, value) {
    try {
      storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  return {
    load: (exercise, part) => read(answerKey(exercise, part)),
    save: (exercise, part, text) => write(answerKey(exercise, part), text),
    isCompleted: (exercise) => read(statusKey(exercise)) === 'completed',
    setStatus: (exercise, status) => write(statusKey(exercise), status),

    // `originals` is the starting text of each code box in the exercise.
    adoptLegacy(exercise, originals) {
      const claimKey = `sf:v2:claimed:${exercise}`;
      const legacy = read(`sf:unknown:${exercise}`);
      if (!legacy?.trim() || read(claimKey)) return;

      const part = bestMatch(legacy, originals);
      if (part < 0) return;
      if (read(answerKey(exercise, part)) === null && !write(answerKey(exercise, part), legacy)) return;
      // Some exercise names appear in two chapters; only the first match gets it.
      write(claimKey, chapter);
    },
  };
}

// An old save does not say which box it came from, so pick the box declaring
// the most names in common with it. Returns -1 when nothing matches.
function bestMatch(text, originals) {
  const names = new Set(declaredNames(text));
  if (names.size === 0) return originals.length === 1 ? 0 : -1;

  const scores = originals.map(o => declaredNames(o).filter(n => names.has(n)).length);
  const best = Math.max(...scores);
  return best > 0 ? scores.indexOf(best) : -1;
}
