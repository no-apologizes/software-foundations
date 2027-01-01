import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inspectAnswer, judgeAnswer, readAssumptions } from '../public/verdict.mjs';

const BOOK = [
  'Definition nandb (b1:bool) (b2:bool) : bool\n (* REPLACE *). Admitted.\n' +
  'Example test1: (nandb true false) = true.\n(* FILL IN HERE *) Admitted.',
];
const DEFINITION = 'Definition nandb (b1 b2 : bool) : bool := negb (andb b1 b2).\n';
const SOLVED = [DEFINITION + 'Example test1 : (nandb true false) = true.\nProof. reflexivity. Qed.'];

describe('inspectAnswer', () => {
  it('sends a finished answer to Rocq', () => {
    assert.deepEqual(inspectAnswer(BOOK, SOLVED), {
      status: 'check', prove: ['nandb', 'test1'], own: ['nandb', 'test1'],
    });
  });

  it('rejects the untouched exercise', () => {
    assert.match(inspectAnswer(BOOK, BOOK).reason, /still Admitted: nandb, test1/);
  });

  it('rejects an answer with its tests deleted', () => {
    assert.match(inspectAnswer(BOOK, [DEFINITION]).reason, /test1 is missing/);
  });

  it('rejects a changed statement', () => {
    const cheat = [DEFINITION + 'Example test1 : true = true.\nProof. reflexivity. Qed.'];
    assert.match(inspectAnswer(BOOK, cheat).reason, /no longer matches/);
  });

  it('accepts Lemma in place of Theorem', () => {
    const result = inspectAnswer(['Theorem t : True. Admitted.'], ['Lemma t : True. Proof. exact I. Qed.']);
    assert.equal(result.status, 'check');
  });

  it('does not pass written exercises automatically', () => {
    const written = ['(* FILL IN HERE *)\nDefinition manual_grade_for_x : option (nat*string) := None.'];
    assert.equal(inspectAnswer(written, written).status, 'manual');
  });

  it('qualifies names by modules closed in the exercise', () => {
    const code = s => [`Module M. Section S. Lemma t : True. ${s} End S. End M. Lemma u : True. Proof. exact I. Qed.`];
    assert.deepEqual(inspectAnswer(code('Admitted.'), code('Proof. exact I. Qed.')).prove, ['M.t', 'u']);
  });
});

describe('readAssumptions', () => {
  it('accepts a closed proof', () => {
    assert.deepEqual(readAssumptions('Closed under the global context', ['t']), { proved: true, dependsOn: [] });
  });

  it('allows unproved facts from other exercises and names them', () => {
    const output = 'Axioms:\nother : 1 = 1\nlong_one :\n  forall n : nat,\n  n = n';
    assert.deepEqual(readAssumptions(output, ['t']), { proved: true, dependsOn: ['other', 'long_one'] });
  });

  it('rejects unproved facts from this exercise', () => {
    assert.equal(readAssumptions('Axioms:\nhelper : False', ['t', 'helper']).proved, false);
  });

  it('rejects disabled safety checks and unreadable output', () => {
    assert.equal(readAssumptions('Axioms:\nt is assumed to be guarded.', ['t']).proved, false);
    assert.equal(readAssumptions('', ['t']).proved, false);
  });
});

describe('judgeAnswer', () => {
  const judge = (current, output) => judgeAnswer({ name: 'nandb', originals: BOOK, current, query: async () => output });

  it('asks Rocq about every proof of a finished answer', async () => {
    const asked = [];
    const verdict = await judgeAnswer({
      name: 'nandb', originals: BOOK, current: SOLVED,
      query: async (text) => { asked.push(text); return 'Closed under the global context'; },
    });
    assert.deepEqual(asked, ['Print Assumptions nandb.', 'Print Assumptions test1.']);
    assert.deepEqual(verdict, { solved: true, summary: 'all proofs verified!' });
  });

  it('allows unproved facts from elsewhere, but names them', async () => {
    const verdict = await judge(SOLVED, 'Axioms:\nother : 1 = 1');
    assert.equal(verdict.solved, true);
    assert.match(verdict.detail, /other/);
  });

  it('rejects an unfinished answer and one that leans on itself', async () => {
    assert.match((await judge(BOOK, '')).detail, /still Admitted/);
    assert.equal((await judge(SOLVED, 'Axioms:\ntest1 : 1 = 1')).solved, false);
  });
});
