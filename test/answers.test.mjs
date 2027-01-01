import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAnswerStore, createSaveQueue, moveBrowserAnswers } from '../public/answers.mjs';

describe('answer store', () => {
  it('starts from what is saved and queues every change', () => {
    const queued = [];
    const saved = { answers: { binary: { 1: 'old' } }, completed: { nandb: true } };
    const store = createAnswerStore('Basics', saved, (...change) => queued.push(change));
    assert.equal(store.load('binary', 1), 'old');
    assert.equal(store.load('binary', 0), null);
    assert.ok(store.isCompleted('nandb'));

    store.save({ exercise: 'binary', part: 0, text: '' });
    store.save({ exercise: 'nandb', completed: false });
    assert.equal(store.load('binary', 0), '');
    assert.ok(!store.isCompleted('nandb'));
    assert.equal(queued.length, 2);

    store.apply({ exercise: 'binary', part: 1, text: 'new' });
    assert.equal(store.load('binary', 1), 'new');
    assert.equal(queued.length, 2, 'a change from elsewhere is not sent back');
  });
});

describe('save queue', () => {
  // `respond()` answers the oldest request still waiting.
  function setup() {
    const sent = [];
    const states = [];
    const waiting = [];
    const queue = createSaveQueue({
      send: (chapter, change) => new Promise((resolve) => { sent.push(change.text); waiting.push(resolve); }),
      onState: (state, reply) => states.push(reply?.failedBackups ? `${state} without ${reply.failedBackups}` : state),
      retryMs: 5,
    });
    const respond = async (ok = true) => {
      waiting.shift()(ok);
      await new Promise(resolve => setTimeout(resolve, 20));
    };
    const type = (text, part = 0) => queue.add('Basics', { exercise: 'a', part, text });
    return { queue, sent, states, respond, type };
  }

  it('sends one change at a time and skips outdated ones', async () => {
    const { queue, sent, states, respond, type } = setup();
    type('a');
    type('ab');
    type('abc');
    assert.deepEqual(sent, ['a']);
    assert.ok(queue.isUnsaved('Basics', { exercise: 'a', part: 0 }));
    await respond();
    assert.deepEqual(sent, ['a', 'abc']);
    await respond();
    assert.ok(queue.isEmpty);
    assert.deepEqual(states, ['saving', 'saved']);
  });

  it('passes on which backups failed', async () => {
    const { states, respond, type } = setup();
    type('a');
    await respond({ failedBackups: ['D:'] });
    assert.deepEqual(states, ['saving', 'saved without D:']);
  });

  it('retries a failed save, with the newest text', async () => {
    const { queue, sent, states, respond, type } = setup();
    type('a');
    await respond(false);
    assert.deepEqual(sent, ['a', 'a']);
    type('ab');
    await respond(false);
    assert.deepEqual(sent, ['a', 'a', 'ab']);
    await respond();
    assert.ok(queue.isEmpty);
    assert.deepEqual(states, ['saving', 'failed', 'failed', 'saved']);
  });

  it('knows which changes of a chapter are unsaved', async () => {
    const { queue, respond, type } = setup();
    type('one', 0);
    type('two', 1);
    assert.deepEqual(queue.unsaved('Basics').map(c => c.text), ['one', 'two']);
    assert.deepEqual(queue.unsaved('Lists'), []);
    await respond();
    await respond();
    assert.deepEqual(queue.unsaved('Basics'), []);
  });
});

describe('moving answers out of the browser', () => {
  function fakeStorage(items) {
    const storage = { ...items };
    Object.defineProperties(storage, {
      getItem: { value: key => storage[key] ?? null },
      removeItem: { value: (key) => { delete storage[key]; } },
    });
    return storage;
  }

  it('erases them only after the server has them', async (t) => {
    const storage = fakeStorage({ 'sf:v2:Basics:nandb:0': 'mine', other: 'kept' });
    const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: false }));
    await assert.rejects(moveBrowserAnswers(storage));
    assert.equal(storage['sf:v2:Basics:nandb:0'], 'mine');

    fetch.mock.mockImplementation(async () => ({ ok: true, json: async () => ({}) }));
    await moveBrowserAnswers(storage);
    assert.deepEqual(Object.keys(storage), ['other']);
    assert.deepEqual(JSON.parse(fetch.mock.calls.at(-1).arguments[1].body), { 'sf:v2:Basics:nandb:0': 'mine' });

    await moveBrowserAnswers(storage);
    assert.equal(fetch.mock.callCount(), 2, 'nothing left to send');
  });
});
