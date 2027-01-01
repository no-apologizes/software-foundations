import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createProver, SentenceError } from '../public/prover.mjs';
import { buildSentences, countToCursor, countToExerciseEnd, executedEnds, mergeBlocks } from '../public/chapter-doc.mjs';

// Behaves like the server: accepts anything except a sentence reading 'bad.'
function fakeRocq() {
  const rocq = { state: [], log: [], alive: false };
  rocq.request = async (type, payload = {}) => {
    rocq.log.push(type);
    if (type === 'init') { rocq.state = []; rocq.alive = true; return {}; }
    if (!rocq.alive) throw new Error('Rocq is not running');
    if (type === 'rewind') { rocq.state.length = payload.count; return { goals: [], messages: [] }; }
    const stop = payload.sentences.indexOf('bad.');
    const accepted = stop < 0 ? payload.sentences.length : stop;
    rocq.state.push(...payload.sentences.slice(0, accepted));
    return { accepted, goals: [], messages: [], error: stop < 0 ? undefined : 'no' };
  };
  return rocq;
}

describe('prover', () => {
  it('runs forward and back to an exact position', async () => {
    const rocq = fakeRocq();
    const prover = createProver(rocq.request);
    await prover.moveTo(['a.', 'b.', 'c.'], 3);
    await prover.moveTo(['a.', 'b.', 'c.'], 1);
    assert.deepEqual(rocq.state, ['a.']);
  });

  it('reruns from the first edited sentence', async () => {
    const rocq = fakeRocq();
    const prover = createProver(rocq.request);
    await prover.moveTo(['a.', 'b.', 'c.'], 3);
    await prover.moveTo(['a.', 'X.', 'c.'], 3);
    assert.deepEqual(rocq.state, ['a.', 'X.', 'c.']);
  });

  it('keeps its place after an error, so the fix runs next', async () => {
    const rocq = fakeRocq();
    const prover = createProver(rocq.request);
    await assert.rejects(prover.moveTo(['a.', 'bad.', 'c.'], 3), err => err instanceof SentenceError && err.index === 1);
    await prover.moveTo(['a.', 'good.', 'c.'], 3);
    assert.deepEqual(rocq.state, ['a.', 'good.', 'c.']);
    assert.equal(rocq.log.filter(t => t === 'init').length, 1);
  });

  it('restarts and replays after Rocq stops', async () => {
    const rocq = fakeRocq();
    const prover = createProver(rocq.request);
    await prover.moveTo(['a.', 'b.', 'c.'], 2);
    rocq.alive = false;
    prover.stopped();
    assert.equal(prover.position(['a.', 'b.', 'c.']), 2);
    await prover.moveTo(['a.', 'b.', 'c.'], 3);
    assert.deepEqual(rocq.state, ['a.', 'b.', 'c.']);
  });

  it('runs long chapters in full', async () => {
    const rocq = fakeRocq();
    const texts = Array.from({ length: 205 }, (_, i) => `s${i}.`);
    await createProver(rocq.request).moveTo(texts, 205);
    assert.deepEqual(rocq.state, texts);
  });
});

describe('sentence positions', () => {
  const block = (type, content, extra) => ({ type, content, ...extra });
  const merged = mergeBlocks([
    block('code', 'Definition a := 1.'),
    block('exercise_start', '(** Exercise *)', { name: 'one' }), block('code', 'X. Admitted.'), block('exercise_end', ''),
    block('exercise_start', '(** Exercise *)', { name: 'two' }),
    block('code', 'Y. Admitted.'), block('prose', '(** then *)'), block('code', 'Z. Admitted.'),
    block('exercise_end', ''),
  ]);

  it('finds an exercise when an earlier one has changed length', () => {
    const answers = { one: 'X. Proof. simpl. Qed.' };
    const doc = buildSentences(merged, (name, part, original) => answers[name] ?? original);
    const two = doc.sentences.filter(s => s.exercise === 'two').map(s => s.text);
    assert.deepEqual(two, ['Y.', 'Admitted.', 'Z.', 'Admitted.']);
    assert.equal(countToExerciseEnd(doc, 'two'), doc.sentences.length);
    assert.equal(doc.sentences[countToCursor(doc, 'two', 1, 1) - 1].text, 'Z.');
  });

  it('reports how far each box has run', () => {
    const doc = buildSentences(merged, (name, part, original) => original);
    const ends = count => executedEnds(doc, count).map(b => [b.exercise, b.part, b.end, b.complete]);
    assert.deepEqual(ends(0).map(b => b[2]), [0, 0, 0, 0]);
    assert.deepEqual(ends(2), [
      [null, 0, 18, true], ['one', 0, 2, false], ['two', 0, 0, false], ['two', 1, 0, false],
    ]);
    assert.ok(ends(7).every(b => b[3]));
  });

  it('includes the sentence the cursor is in, and nothing before the first', () => {
    const doc = buildSentences(merged, (name, part, original) => original);
    assert.equal(countToCursor(doc, 'one', 0, 0), 1);
    assert.equal(countToCursor(doc, 'one', 0, 1), 2);
    assert.equal(countToCursor(doc, 'one', 0, 12), 3);
  });

  it('stops between batches, and mid-batch when Rocq was interrupted', async () => {
    const texts = Array.from({ length: 100 }, (_, i) => `s${i}.`);
    const accepted = [40, 7];
    const prover = createProver(async (type, payload) => {
      if (type !== 'run') return { goals: null, messages: [] };
      const count = accepted.shift();
      return { accepted: count, goals: null, messages: [], stopped: count < payload.sentences.length };
    });
    let isStopped = false;
    const first = await prover.moveTo(texts, 100, { isStopped: () => isStopped, onProgress: () => { isStopped = true; } });
    assert.equal(first.stopped, true);
    assert.equal(prover.position(texts), 40);
    const second = await prover.moveTo(texts, 100);
    assert.equal(second.stopped, true);
    assert.equal(prover.position(texts), 47);
  });
});
