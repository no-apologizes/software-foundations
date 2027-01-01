// Runs every chapter through Rocq exactly as the page does.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSession } from '../rocq-bridge.mjs';
import { mergeBlocks, buildSentences } from '../public/chapter-doc.mjs';
import { needsRocq } from './needs-rocq.mjs';

const load = file => JSON.parse(readFileSync(new URL(`../chapters/lf/${file}`, import.meta.url), 'utf8'));

describe('parsed chapters', () => {
  it('leave no exercise heading unrecognised', () => {
    for (const { file } of load('_index.json').chapters) {
      const missed = load(file).blocks.filter(b => b.type === 'heading' && /^\(\*\* \*+ *Exercise *:/.test(b.content));
      assert.deepEqual(missed.map(b => b.content.split('\n')[0]), [], file);
    }
  });
});

describe('exercises', () => {
  it('are all shown on their own, and hold only what is theirs', () => {
    for (const { file } of load('_index.json').chapters) {
      const { blocks } = load(file);
      const listed = blocks.filter(b => b.type === 'exercise_start').map(b => b.name);
      const shown = mergeBlocks(blocks).filter(b => b.type === 'exercise');
      assert.deepEqual(shown.map(e => e.name), listed, file);
      for (const { name, codeBlocks } of shown) {
        assert.ok(!codeBlocks.some(b => b.type === 'heading' && b.level < 4), `${name} runs into the next section`);
      }
    }
  });
});

describe('chapters', { concurrency: 4, ...needsRocq }, () => {
  for (const { name, file } of load('_index.json').chapters) {
    it(name, async () => {
      const { sentences } = buildSentences(mergeBlocks(load(file).blocks), (exercise, part, original) => original);
      const session = createSession();
      try {
        await session.init();
        const { accepted, error } = await session.run(sentences.map(s => s.text));
        assert.equal(error, undefined, `sentence ${accepted + 1}: ${sentences[accepted]?.text}\n${error}`);
        assert.equal(accepted, sentences.length);
      } finally {
        await session.quit();
      }
    });
  }
});
