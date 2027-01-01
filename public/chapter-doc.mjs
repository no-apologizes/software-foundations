// Turns parsed chapter blocks into the units the page renders and runs.

import { splitSentences } from './sentences.mjs';

export function stripCoqdoc(content) {
  let inner = content;
  if (inner.startsWith('(**')) inner = inner.slice(3);
  if (inner.endsWith('*)')) inner = inner.slice(0, -2);
  return inner.replace(END_MARK, '').trim();
}

// `[]` on the last line of a comment ends an exercise, in a comment of its own or not.
const END_MARK = /(?:^|\n)[ \t]*\[\]\s*$/;
const endsExercise = block =>
  block.type === 'exercise_end' ||
  (block.type !== 'code' && END_MARK.test(block.content.replace(/\*\)$/, '')));

export function isSeparatorComment(content) {
  const inner = content.slice(2, -2).trim();
  return /^[#=\-*]+$/.test(inner);
}

export function mergeBlocks(blocks) {
  const merged = [];
  let i = 0;

  while (i < blocks.length) {
    const block = blocks[i];

    if (block.type === 'exercise_start') {
      // Collect everything from exercise_start to exercise_end
      const exercise = {
        type: 'exercise',
        name: block.name,
        stars: block.stars,
        category: block.category,
        // The description below the heading, without `**** Exercise: 2 stars, ... (name)`
        prose: stripCoqdoc(block.content).replace(/^\*+\s*Exercise\s*:[^(]*\([^)]*\)\s*/, ''),
        codeBlocks: [],
      };

      let hasEnded = endsExercise(block);
      i++;
      let codeAccum = '';

      while (!hasEnded && i < blocks.length && blocks[i].type !== 'exercise_start') {
        const b = blocks[i];
        hasEnded = endsExercise(b);
        if (b.type === 'code' || b.type === 'comment') {
          codeAccum += b.content;
        } else if (b.type === 'prose') {
          // Flush accumulated code
          if (codeAccum.trim()) {
            exercise.codeBlocks.push({ type: 'code', content: codeAccum });
            codeAccum = '';
          }
          exercise.codeBlocks.push({ type: 'prose', content: b.content });
        } else if (b.type === 'heading') {
          if (codeAccum.trim()) {
            exercise.codeBlocks.push({ type: 'code', content: codeAccum });
            codeAccum = '';
          }
          exercise.codeBlocks.push({ type: 'heading', content: b.content, level: b.level });
        }
        i++;
      }
      if (codeAccum.trim()) {
        exercise.codeBlocks.push({ type: 'code', content: codeAccum });
      }

      merged.push(exercise);
      continue;
    }

    // Outside exercises: merge consecutive code+comment blocks into one read-only block
    if (block.type === 'code' || block.type === 'comment') {
      if (block.type === 'comment' && isSeparatorComment(block.content)) {
        merged.push({ type: 'separator' });
        i++;
        continue;
      }

      let codeAccum = block.content;
      i++;
      while (i < blocks.length) {
        const next = blocks[i];
        if (next.type === 'code') {
          codeAccum += next.content;
          i++;
        } else if (next.type === 'comment') {
          if (isSeparatorComment(next.content)) break;
          codeAccum += next.content;
          i++;
        } else {
          break;
        }
      }
      if (codeAccum.trim()) {
        merged.push({ type: 'readonly_code', content: codeAccum });
      }
      continue;
    }

    // Pass through headings, prose, etc.
    merged.push(block);
    i++;
  }

  return merged;
}

// Flattens merged blocks into the chapter's sentences, in the order Rocq sees them.
// `getText(exercise, part, original)` supplies the current text of a code box.
//
// Returns:
//   sentences: [{ text, start, end, exercise, part }]
//   boxes:     [{ exercise, part, first, count }], where `first` indexes `sentences`
// Code outside exercises has a null exercise, and its `part` counts such blocks.
export function buildSentences(merged, getText) {
  const sentences = [];
  const boxes = [];

  let readonlyCount = 0;

  const append = (code, exercise, part) => {
    const first = sentences.length;
    for (const s of splitSentences(code)) sentences.push({ ...s, exercise, part });
    boxes.push({ exercise, part, first, count: sentences.length - first });
  };

  for (const block of merged) {
    if (block.type === 'readonly_code') {
      append(block.content, null, readonlyCount++);
    } else if (block.type === 'exercise') {
      codeParts(block).forEach((original, part) => {
        append(getText(block.name, part, original), block.name, part);
      });
    }
  }
  return { sentences, boxes };
}

// Starting text of each code box in an exercise.
export function codeParts(exercise) {
  return exercise.codeBlocks.filter(p => p.type === 'code').map(p => p.content);
}

// How many sentences to run to reach the cursor, including the one it is in.
export function countToCursor(doc, exercise, part, offset) {
  const box = doc.boxes.find(b => b.exercise === exercise && b.part === part);
  const inBox = doc.sentences.slice(box.first, box.first + box.count);
  return box.first + inBox.filter(s => s.start < offset).length;
}

// How far each box has run once the first `count` sentences are in effect:
// `end` is the offset just past its last executed sentence, 0 if there is none.
export function executedEnds(doc, count) {
  return doc.boxes.map(({ exercise, part, first, count: size }) => {
    const done = Math.min(Math.max(count - first, 0), size);
    return {
      exercise,
      part,
      end: done > 0 ? doc.sentences[first + done - 1].end : 0,
      complete: size > 0 && done === size,
    };
  });
}

// How many sentences to run to finish the exercise.
export function countToExerciseEnd(doc, exercise) {
  const last = doc.boxes.findLast(b => b.exercise === exercise);
  return last.first + last.count;
}
