// Turns parsed chapter blocks into the units the page renders and runs.

export function stripCoqdoc(content) {
  let inner = content;
  if (inner.startsWith('(**')) inner = inner.slice(3);
  if (inner.endsWith('*)')) inner = inner.slice(0, -2);
  return inner.trim();
}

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
        prose: stripCoqdoc(block.content).replace(/^\*+\s*Exercise:\s*/i, '').replace(/^\d+\s+stars?,\s*\w+\s*\([^)]+\)\s*/i, ''),
        proseRaw: block.content,
        codeBlocks: [],
      };

      // Extract the prose description from the exercise heading
      const headingInner = stripCoqdoc(block.content);
      const afterStars = headingInner.replace(/^\*+\s*/, '');
      exercise.heading = afterStars;

      i++;
      let codeAccum = '';

      while (i < blocks.length && blocks[i].type !== 'exercise_end') {
        const b = blocks[i];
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
      if (i < blocks.length) i++; // skip exercise_end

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
