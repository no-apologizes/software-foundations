import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../rocq-bridge.mjs';

let session;

afterEach(async () => {
  if (session) {
    await session.quit().catch(() => {});
    session = null;
  }
});

describe('bridge session', () => {
  it('init returns state id 1', async () => {
    session = createSession(['-Q', '.', 'LF']);
    const stateId = await session.init();
    assert.equal(stateId, 1);
  });

  it('add returns a state id > 1', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    const stateId = await session.add('Inductive day : Type := | monday.');
    assert.ok(stateId > 1, `expected state > 1, got ${stateId}`);
  });

  it('goal returns goals after a Lemma', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    await session.add('Lemma trivial_lemma : 1 = 1.');
    await session.add('Proof.');
    const goals = await session.goal();
    assert.ok(Array.isArray(goals));
    assert.ok(goals.length > 0, 'expected at least one goal');
    assert.ok(goals[0].conclusion.includes('1 = 1'));
  });

  it('step adds and returns goals', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    const r1 = await session.step('Lemma step_test : 1 = 1.');
    assert.ok(r1.stateId > 1);
    const r2 = await session.step('Proof.');
    assert.ok(r2.goals.length > 0);
  });

  it('back retracts to previous state', async () => {
    session = createSession(['-Q', '.', 'LF']);
    const initId = await session.init();
    await session.add('Definition foo := 1.');
    const result = await session.back();
    assert.equal(result.stateId, initId);
  });

  it('query emits message with output', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    await session.add('Definition bar := 42.');
    const messages = [];
    session.on('message', (info) => messages.push(info.message));
    await session.query('About bar.');
    // Give feedback a moment to arrive
    await new Promise(r => setTimeout(r, 500));
    const combined = messages.join(' ');
    assert.ok(combined.includes('bar'), `expected "bar" in messages, got: "${combined}"`);
  });

  it('runTo processes multiple sentences', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    const result = await session.runTo([
      'Definition a := 1.',
      'Definition b := 2.',
      'Definition c := 3.',
    ]);
    assert.equal(result.stateIds.length, 3);
    assert.ok(result.stateIds.every(id => id > 1));
  });

  it('detects errors from invalid sentences', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    await assert.rejects(
      () => session.add('This is not valid Rocq.'),
      (err) => {
        assert.ok(err.message.length > 0);
        return true;
      }
    );
  });

  it('goal returns empty when no proof is open', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    await session.add('Definition z := 0.');
    const goals = await session.goal();
    assert.deepEqual(goals, []);
  });

  it('proves and closes a lemma', async () => {
    session = createSession(['-Q', '.', 'LF']);
    await session.init();
    await session.add('Lemma refl_test : 1 = 1.');
    await session.add('Proof.');
    await session.add('reflexivity.');
    await session.add('Qed.');
    const goals = await session.goal();
    assert.deepEqual(goals, []);
  });
});
