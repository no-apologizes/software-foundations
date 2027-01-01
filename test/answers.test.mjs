import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAnswerStore } from '../public/answers.mjs';

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
  };
}

describe('answer store', () => {
  it('keeps each box of an exercise separate', () => {
    const store = createAnswerStore(fakeStorage(), 'Basics');
    store.save('binary', 0, 'first');
    store.save('binary', 1, 'second');
    assert.equal(store.load('binary', 0), 'first');
    assert.equal(store.load('binary', 1), 'second');
    assert.equal(store.load('binary', 2), null);
  });

  it('keeps same-named exercises in different chapters separate', () => {
    const storage = fakeStorage();
    createAnswerStore(storage, 'Logic').save('and_assoc', 0, 'logic');
    assert.equal(createAnswerStore(storage, 'ProofObjects').load('and_assoc', 0), null);
  });

  it('reports a failed save', () => {
    const storage = { getItem: () => null, setItem() { throw new Error('QuotaExceeded'); } };
    assert.equal(createAnswerStore(storage, 'Basics').save('nandb', 0, 'x'), false);
  });

  it('carries over an old answer and leaves the old key alone', () => {
    const old = 'Definition nandb (a b : bool) := true.';
    const storage = fakeStorage({ 'sf:unknown:nandb': old });
    const store = createAnswerStore(storage, 'Basics');
    store.adoptLegacy('nandb', ['Definition nandb (b1 b2 : bool) : bool. Admitted.']);
    assert.equal(store.load('nandb', 0), old);
    assert.equal(storage.map.get('sf:unknown:nandb'), old);
  });

  it('puts an old multi-box answer in the box it came from', () => {
    const storage = fakeStorage({ 'sf:unknown:binary': 'Fixpoint incr (m : bin) : bin := m.' });
    const store = createAnswerStore(storage, 'Basics');
    store.adoptLegacy('binary', ['Inductive bin : Type := | Z.', 'Fixpoint incr (m:bin) : bin. Admitted.']);
    assert.equal(store.load('binary', 0), null);
    assert.match(store.load('binary', 1), /incr/);
  });

  it('never overwrites a newer answer, and ignores blank old ones', () => {
    const storage = fakeStorage({ 'sf:unknown:a': 'Definition a := 1.', 'sf:unknown:b': '' });
    const store = createAnswerStore(storage, 'Basics');
    store.save('a', 0, 'Definition a := 2.');
    store.adoptLegacy('a', ['Definition a := 0.']);
    store.adoptLegacy('b', ['Definition b := 0.']);
    assert.equal(store.load('a', 0), 'Definition a := 2.');
    assert.equal(store.load('b', 0), null);
  });

  it('gives an old answer to only one chapter', () => {
    const storage = fakeStorage({ 'sf:unknown:t': 'Theorem t : True.' });
    createAnswerStore(storage, 'Basics').adoptLegacy('t', ['Theorem t : True.']);
    const later = createAnswerStore(storage, 'AltAuto');
    later.adoptLegacy('t', ['Theorem t : True.']);
    assert.equal(later.load('t', 0), null);
  });
});
