import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SENTENCE_START, TERM, tokenizeLine } from '../public/rocq-tokens.mjs';
import { namesIn } from '../public/rocq-names.mjs';
import { highlightRocq, highlightTerm } from '../public/rocq-language.mjs';

// { text: type } for code of one or more lines; a repeated text keeps its last type.
function typesIn(code, { state = SENTENCE_START, names } = {}) {
  const types = {};
  for (const line of code.split('\n')) {
    const result = tokenizeLine(line, state, names);
    state = result.state;
    for (const { start, end, type } of result.tokens) types[line.slice(start, end)] = type;
  }
  return types;
}

const assertTypes = (code, expected, options) => {
  const types = typesIn(code, options);
  for (const [text, type] of Object.entries(expected)) assert.equal(types[text], type ?? undefined, `${text} in ${code}`);
};

describe('tokenizer', () => {
  it('tells a tactic from a function with the same name', () => {
    assertTypes('split.', { split: 'tactic' });
    const names = new Map([['split', 'function']]);
    assertTypes('Compute split [(1,2)].', { Compute: 'command', split: 'function' }, { names });
    assertTypes('Fixpoint split (l : list nat) := l.', { split: 'function', l: 'variable', list: 'type' });
  });

  it('marks what is declared', () => {
    assertTypes('Theorem add_0_r : forall n m : nat, n = m.', { Theorem: 'command', add_0_r: 'theorem', forall: 'keyword' });
    assertTypes('Definition f {X : Type} (x y:X) := fun z => z.', { f: 'function', y: 'variable', Type: 'sort' });
    assertTypes('Module Export M.', { Export: 'import', M: 'module' });
    assertTypes('Ltac inv H := inversion H; subst.', { inv: 'tactic', inversion: 'tactic', subst: 'tactic' });
    assertTypes('Tactic Notation "go" := simpl.', { Tactic: 'command', simpl: 'tactic' });
  });

  it('does not take the head of a list for a binder', () => {
    assertTypes('Compute (x :: l).', { x: null });
  });

  it('handles bullets, selectors and braces', () => {
    assertTypes('- simpl.', { '-': 'bullet', simpl: 'tactic' });
    assertTypes('2: { lia. }', { '2:': 'bullet', '{': 'bullet', lia: 'tactic', '}': 'bullet' });
    assertTypes('rewrite -> H.', { '->': 'operator' });
  });

  it('handles words in front of a sentence', () => {
    assertTypes('Fail Definition x := 1.', { Fail: 'debug', Definition: 'command', x: 'function' });
    assertTypes('Fail simpl.', { Fail: 'debug', simpl: 'tactic' });
    assertTypes('#[global] Instance e : Eq.', { '#[global]': 'import', Instance: 'command', e: 'function' });
  });

  it('warns about unfinished proofs', () => {
    assertTypes('Proof. admit. Admitted.', { Proof: 'command', admit: 'admit', Admitted: 'admit' });
  });

  it('carries comments and strings over lines', () => {
    assertTypes('(* a (* b\nc *) "*)"\nd *) simpl.', { 'c *) "*)"': 'comment', 'd *)': 'comment', simpl: 'tactic' });
    assertTypes('Notation "a\nsimpl ""q"" b" := c.', { 'simpl ""q"" b"': 'string', ':=': 'operator' });
  });

  it('ends a sentence only at a period followed by a space', () => {
    assertTypes('apply Nat.add_comm. Qed.', { 'Nat.': 'module', add_comm: 'theorem', Qed: 'command' },
      { names: new Map([['add_comm', 'theorem']]) });
    assertTypes('Notation "[ x ; .. ; y ]" := (cons x .. (cons y [])).', { cons: 'constructor' });
  });

  it('reads a goal as a term', () => {
    assertTypes('exists n, left n = true', { exists: 'keyword', n: 'variable', left: null, true: 'constructor' }, { state: TERM });
  });
});

describe('namesIn', () => {
  const names = code => Object.fromEntries(namesIn(code));

  it('finds types with their constructors', () => {
    assert.deepEqual(names("Inductive day : Type :=\n  | mon (* | no *)\n  | tue' (n : nat)."),
      { day: 'type', mon: 'constructor', "tue'": 'constructor' });
    assert.deepEqual(names('Inductive bb := B | C | d.'), { bb: 'type', B: 'constructor', C: 'constructor' });
  });

  it('finds record fields, but not the items of a list', () => {
    assert.deepEqual(names('Record pt := mk { px : nat; py : nat }.'),
      { pt: 'type', mk: 'constructor', px: 'function', py: 'function' });
    assert.deepEqual(names('Inductive P : list nat -> Prop := | p1 (a b : nat) : P [a;b].'), { P: 'type', p1: 'constructor' });
  });

  it('finds mutual definitions, but not match branches', () => {
    assert.deepEqual(names('Fixpoint ev n := match n with O => true | S m => od m end with od (n : nat) := false.'),
      { ev: 'function', od: 'function' });
  });

  it('finds nothing in tactics and other commands', () => {
    for (const code of ['simpl.', 'Check foo.', 'Module M.', 'Variable x : nat.']) assert.deepEqual(names(code), {});
  });
});

describe('highlighting', () => {
  it('changes nothing but the markup', () => {
    const code = 'Definition a := 1 <> 2. (* & *)\n  ?!é "x".';
    const text = html => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    assert.equal(text(highlightRocq(code)), code);
    assert.equal(text(highlightTerm('a < b')), 'a < b');
  });
});
