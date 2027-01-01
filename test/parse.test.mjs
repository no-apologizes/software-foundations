import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  tokenize,
  classifyCoqdoc,
  parseChapter,
  parseCoqProject,
  extractDeclarations,
} from '../parse-chapters.mjs';

describe('tokenize', () => {
  it('splits code and comments', () => {
    const src = 'Definition x := 1. (* a comment *) Definition y := 2.';
    const blocks = tokenize(Buffer.from(src));
    assert.equal(blocks.length, 3);
    assert.equal(blocks[0].type, 'code');
    assert.equal(blocks[1].type, 'comment');
    assert.equal(blocks[2].type, 'code');
  });

  it('handles nested comments', () => {
    const src = '(* outer (* inner *) still outer *)';
    const blocks = tokenize(Buffer.from(src));
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].type, 'comment');
  });

  it('detects coqdoc comments', () => {
    const src = '(** This is coqdoc *)';
    const blocks = tokenize(Buffer.from(src));
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].type, 'coqdoc');
  });

  it('distinguishes (** from (**)', () => {
    // (**) is not coqdoc — it's (* then *)
    const src = '(**) some code';
    const blocks = tokenize(Buffer.from(src));
    // (**) closes the comment immediately
    assert.ok(blocks.some(b => b.type === 'comment'));
  });

  it('handles strings in code', () => {
    const src = 'Definition s := "hello (* not a comment *)".';
    const blocks = tokenize(Buffer.from(src));
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].type, 'code');
  });

  it('handles escaped quotes in strings', () => {
    const src = 'Definition s := "he""llo".';
    const blocks = tokenize(Buffer.from(src));
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].type, 'code');
  });

  it('returns empty for empty input', () => {
    const blocks = tokenize(Buffer.from(''));
    assert.equal(blocks.length, 0);
  });
});

describe('classifyCoqdoc', () => {
  it('recognizes exercise start', () => {
    const inner = '**** Exercise: 2 stars, standard (nandb)';
    const info = classifyCoqdoc(inner);
    assert.equal(info.subtype, 'exercise_start');
    assert.equal(info.stars, 2);
    assert.equal(info.name, 'nandb');
    assert.equal(info.category, 'standard');
  });

  it('recognizes exercise with extra category', () => {
    const inner = '**** Exercise: 3 stars, standard, optional (andb_eq_orb)';
    const info = classifyCoqdoc(inner);
    assert.equal(info.subtype, 'exercise_start');
    assert.equal(info.stars, 3);
    assert.equal(info.name, 'andb_eq_orb');
    assert.equal(info.category, 'optional');
  });

  it('recognizes exercise end', () => {
    const info = classifyCoqdoc('[]');
    assert.equal(info.subtype, 'exercise_end');
  });

  it('recognizes headings by star count', () => {
    const info = classifyCoqdoc('* Introduction');
    assert.equal(info.subtype, 'heading');
    assert.equal(info.level, 1);
  });

  it('recognizes multi-level headings', () => {
    const info = classifyCoqdoc('** Sub heading');
    assert.equal(info.subtype, 'heading');
    assert.equal(info.level, 2);
  });

  it('classifies plain text as prose', () => {
    const info = classifyCoqdoc('This is some explanation.');
    assert.equal(info.subtype, 'prose');
  });
});

describe('exercise headings', () => {
  const classify = tags => classifyCoqdoc(` **** Exercise: 2 stars, ${tags} (foo)\n\n    Text. `);

  it('reads every kind of tag', () => {
    for (const [tags, category] of [
      ['standard', 'standard'],
      ['standard, optional', 'optional'],
      ['standard, especially useful', 'especially useful'],
      ['advanced, especially useful', 'advanced, especially useful'],
    ]) {
      assert.deepEqual(classify(tags), { subtype: 'exercise_start', stars: 2, category, name: 'foo' });
    }
  });
});

describe('extractDeclarations', () => {
  it('finds Definition', () => {
    const decls = extractDeclarations('Definition nandb (b1:bool) (b2:bool) : bool :=');
    assert.deepEqual(decls, ['nandb']);
  });

  it('finds Theorem and Lemma', () => {
    const code = 'Theorem plus_comm : forall n m, n + m = m + n.\nLemma plus_0_r : forall n, n + 0 = n.';
    const decls = extractDeclarations(code);
    assert.ok(decls.includes('plus_comm'));
    assert.ok(decls.includes('plus_0_r'));
  });

  it('finds Fixpoint', () => {
    const decls = extractDeclarations('Fixpoint factorial (n:nat) : nat :=');
    assert.deepEqual(decls, ['factorial']);
  });

  it('returns empty for no declarations', () => {
    const decls = extractDeclarations('match x with | O => 1 end.');
    assert.deepEqual(decls, []);
  });
});

describe('parseCoqProject', () => {
  it('parses -Q flags', () => {
    const flags = parseCoqProject('-Q . LF\n');
    assert.deepEqual(flags, [{ flag: '-Q', path: '.', name: 'LF' }]);
  });

  it('parses multiple flags', () => {
    const flags = parseCoqProject('-Q . LF -Q ../plf PLF');
    assert.deepEqual(flags, [
      { flag: '-Q', path: '.', name: 'LF' },
      { flag: '-Q', path: '../plf', name: 'PLF' },
    ]);
  });

  it('parses -R flags', () => {
    const flags = parseCoqProject('-R . MyLib');
    assert.deepEqual(flags, [{ flag: '-R', path: '.', name: 'MyLib' }]);
  });

  it('returns empty for empty input', () => {
    const flags = parseCoqProject('');
    assert.deepEqual(flags, []);
  });
});

describe('parseChapter', () => {
  it('parses a minimal chapter', () => {
    const src = '(** * My Chapter *)\n\nDefinition x := 1.\n';
    const ch = parseChapter(Buffer.from(src), 'Test', 'lf', 0);
    assert.equal(ch.chapter, 'Test');
    assert.equal(ch.volume, 'lf');
    assert.ok(ch.blocks.length > 0);
    assert.ok(ch.blocks.some(b => b.type === 'heading'));
    assert.ok(ch.blocks.some(b => b.type === 'code'));
  });

  it('detects exercises', () => {
    const src = [
      '(** **** Exercise: 1 star, standard (test_ex)',
      '    Some instructions. *)',
      'Definition test_ex := 1.',
      '(** [] *)',
    ].join('\n');
    const ch = parseChapter(Buffer.from(src), 'Test', 'lf', 0);
    const exStart = ch.blocks.find(b => b.type === 'exercise_start');
    assert.ok(exStart, 'should find exercise_start');
    assert.equal(exStart.name, 'test_ex');
    assert.equal(exStart.stars, 1);
    assert.equal(exStart.category, 'standard');

    const exEnd = ch.blocks.find(b => b.type === 'exercise_end');
    assert.ok(exEnd, 'should find exercise_end');
  });

  it('extracts title from first heading', () => {
    const src = '(** * Basics: Functional Programming in Rocq *)\nDefinition x := 1.\n';
    const ch = parseChapter(Buffer.from(src), 'Basics', 'lf', 0);
    assert.equal(ch.title, 'Basics: Functional Programming in Rocq');
  });
});
