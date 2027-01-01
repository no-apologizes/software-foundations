import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitSentences, normalize, declaredNames } from '../public/sentences.mjs';

const texts = code => splitSentences(code).map(s => s.text);

describe('splitSentences', () => {
  const cases = [
    ['separates bullets from tactics', '- simpl. -- reflexivity.', ['-', 'simpl.', '--', 'reflexivity.']],
    ['needs no space after a bullet or brace', '-simpl. {reflexivity.}', ['-', 'simpl.', '{', 'reflexivity.}']],
    ['splits nested braces', '} { simpl. }', ['}', '{', 'simpl.', '}']],
    ['splits goal selectors', '2: { simpl. } [foo]: { auto. }', ['2: {', 'simpl.', '}', '[foo]: {', 'auto.', '}']],
    ['keeps qualified names whole', 'apply Nat.add_comm. Qed.', ['apply Nat.add_comm.', 'Qed.']],
    ['ends a sentence at three dots', 'auto... Qed.', ['auto...', 'Qed.']],
    ['keeps two dots inside notations', 'Notation "[ x ; .. ; y ]" := (cons x .. (cons y nil) ..).', ['Notation "[ x ; .. ; y ]" := (cons x .. (cons y nil) ..).']],
    ['ignores periods in strings and comments', 'Check "a. b". (* c. d. *) Qed.', ['Check "a. b".', 'Qed.']],
    ['drops a comment after a brace', '} (* done *)', ['}']],
    ['drops comments with strings inside', '(* "*)" *) Qed.', ['Qed.']],
    ['keeps an unfinished sentence', 'simpl. refl', ['simpl.', 'refl']],
    ['handles blank input', ' \n (* x *) ', []],
  ];
  for (const [name, code, expected] of cases) {
    it(name, () => assert.deepEqual(texts(code), expected));
  }

  it('reports offsets into the source', () => {
    const code = '(* hi *)\nProof. - simpl.';
    for (const s of splitSentences(code)) assert.equal(code.slice(s.start, s.end), s.text);
  });
});

describe('normalize', () => {
  it('ignores comments and spacing but not content', () => {
    assert.equal(normalize('Example t : (* c *)  (f true)\n = true.'), normalize('Example t: (f true)=true.'));
    assert.notEqual(normalize('Example t : a b = c.'), normalize('Example t : ab = c.'));
  });
});

describe('declaredNames', () => {
  it('finds declarations past attributes and comments', () => {
    assert.deepEqual(
      declaredNames("Definition f' := 1. #[local] Instance i : C := x. Theorem (* c *) t : True. Proof. Qed."),
      ["f'", 'i', 't'],
    );
  });
});
