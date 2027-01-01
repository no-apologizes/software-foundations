import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../rocq-bridge.mjs';
import { needsRocq } from './needs-rocq.mjs';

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

describe('bridge session', needsRocq, () => {
  it('returns the goals after each run', async () => {
    await open();
    const { accepted, goals } = await session.run(['Lemma x : 1 = 1.', 'Proof.']);
    assert.equal(accepted, 2);
    assert.equal(goals.focused[0].conclusion, '1 = 1');
  });

  it('has no goals once a proof is closed', async () => {
    await open();
    const result = await session.run(['Lemma x : 1 = 1.', 'Proof.', 'reflexivity.', 'Qed.']);
    assert.equal(result.goals, null);
    assert.equal(result.error, undefined);
  });

  it('recovers after a failing tactic', async () => {
    await open();
    const failed = await session.run(['Lemma x : 1 = 1.', 'discriminate.', 'reflexivity.']);
    assert.equal(failed.accepted, 1);
    assert.ok(failed.error);
    assert.equal(failed.goals.focused[0].conclusion, '1 = 1');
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
    assert.equal(goals.focused[0].conclusion, '1 = 1');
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
    assert.equal(goals.focused[0].conclusion, '1 ≤ 2');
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

  it('counts the goals outside the current bullet', async () => {
    await open();
    const { goals } = await session.run(['Lemma x : True /\\ (True /\\ True).', 'split.', '-', 'exact I.']);
    assert.deepEqual(goals, { focused: [], unfocused: 1, shelved: 0, admitted: 0 });
    const nested = await session.run(['-', 'split.', '+']);
    assert.equal(nested.goals.focused.length, 1);
    assert.equal(nested.goals.unfocused, 1);
    const skipped = await session.run(['admit.', '+', 'exact I.']);
    assert.deepEqual(skipped.goals, { focused: [], unfocused: 0, shelved: 0, admitted: 1 });
  });

  it('can be stopped in the middle of a run, and carries on', async () => {
    await open();
    const running = session.run(['Lemma x : True.', 'repeat (assert True by exact I).', 'exact I.']);
    setTimeout(() => session.interrupt(), 500);
    const stopped = await running;
    assert.equal(stopped.stopped, true);
    assert.deepEqual(stopped.messages, []);
    assert.equal(stopped.accepted, 1);
    assert.equal(stopped.goals.focused[0].conclusion, 'True');
    const rest = await session.run(['exact I.', 'Qed.']);
    assert.equal(rest.accepted, 2);
    assert.equal(rest.error, undefined);
  });

  it('is not disturbed by a stop that comes too late', async () => {
    await open();
    for (let i = 0; i < 5; i++) {
      const running = session.run([`Definition late${i} := ${i}.`]);
      session.interrupt();
      const { accepted } = await running;
      const next = await session.run(accepted ? [] : [`Definition late${i} := ${i}.`]);
      assert.equal(next.error, undefined);
    }
    await session.interrupt(); // nothing is running
    assert.equal((await session.run(['Compute late4.'])).messages.length, 1);
  });
});
