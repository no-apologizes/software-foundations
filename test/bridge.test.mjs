import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../rocq-bridge.mjs';

let session;

async function open() {
  session = createSession();
  await session.init();
  return session;
}

afterEach(async () => {
  await session?.quit();
  session = null;
});

describe('bridge session', () => {
  it('returns the goals after each run', async () => {
    await open();
    const { accepted, goals } = await session.run(['Lemma x : 1 = 1.', 'Proof.']);
    assert.equal(accepted, 2);
    assert.equal(goals[0].conclusion, '1 = 1');
  });

  it('has no goals once a proof is closed', async () => {
    await open();
    const result = await session.run(['Lemma x : 1 = 1.', 'Proof.', 'reflexivity.', 'Qed.']);
    assert.deepEqual(result.goals, []);
    assert.equal(result.error, undefined);
  });

  it('recovers after a failing tactic', async () => {
    await open();
    const failed = await session.run(['Lemma x : 1 = 1.', 'discriminate.', 'reflexivity.']);
    assert.equal(failed.accepted, 1);
    assert.ok(failed.error);
    assert.equal(failed.goals[0].conclusion, '1 = 1');
    const fixed = await session.run(['reflexivity.', 'Qed.']);
    assert.equal(fixed.accepted, 2);
    assert.equal(fixed.error, undefined);
  });

  it('recovers after a syntax error', async () => {
    await open();
    assert.ok((await session.run(['This is not valid Rocq.'])).error);
    assert.equal((await session.run(['Definition a := 1.'])).accepted, 1);
  });

  it('rewinds into the middle of a finished proof', async () => {
    await open();
    await session.run(['Lemma x : 1 = 1.', 'Proof.', 'reflexivity.', 'Qed.', 'Definition y := 2.']);
    const { goals } = await session.rewind(2);
    assert.equal(goals[0].conclusion, '1 = 1');
    assert.equal((await session.run(['reflexivity.', 'Qed.', 'Definition y := 3.'])).accepted, 3);
  });

  it('rewinds to the start', async () => {
    await open();
    await session.run(['Definition a := 1.']);
    await session.rewind(0);
    assert.equal((await session.run(['Definition a := 2.'])).accepted, 1);
  });

  it('returns what commands print', async () => {
    await open();
    const { messages } = await session.run(['Compute 1 + 1.']);
    assert.match(messages.join(), /= 2/);
    assert.deepEqual((await session.run(['Definition bar := 42.'])).messages, []);
    assert.match(await session.query('Print Assumptions bar.'), /Closed under the global context/);
  });

  it('keeps non-ASCII output intact', async () => {
    await open();
    const { goals } = await session.run(['Notation "a ≤ b" := (le a b) (at level 70).', 'Lemma x : 1 ≤ 2.']);
    assert.equal(goals[0].conclusion, '1 ≤ 2');
  });

  it('does not pass flags through a shell', async () => {
    session = createSession({ flags: ['-Q', '.', '$(sleep 5)'] });
    const started = Date.now();
    await session.init().catch(() => {});
    assert.ok(Date.now() - started < 4000);
  });

  it('can be stopped while a tactic runs forever', async () => {
    await open();
    await session.run(['Lemma x : 1 = 1.']);
    const running = session.run(['repeat (assert True by exact I).']);
    await new Promise(resolve => setTimeout(resolve, 300));
    const started = Date.now();
    await session.quit();
    await assert.rejects(running);
    assert.ok(Date.now() - started < 3500);
  });
});
