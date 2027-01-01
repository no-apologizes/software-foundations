import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAnswerFiles } from '../answer-files.mjs';
import { loadBook } from '../book.mjs';

const book = new Map([
  ['Basics', new Map([
    ['nandb', ['Definition nandb (b1 b2 : bool) : bool. Admitted.']],
    ['binary', ['Inductive bin : Type := | Z.', 'Fixpoint incr (m:bin) : bin. Admitted.']],
  ])],
  ['Logic', new Map([['nandb', ['Definition nandb := 0.']]])],
]);

let dir;
let files;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sf-answers-'));
  files = createAnswerFiles(dir, book);
});
afterEach(() => rmSync(dir, { recursive: true }));

describe('answer files', () => {
  it('keeps answers after a restart, per chapter and box', () => {
    files.save('Basics', { exercise: 'binary', part: 0, text: 'first ∀' });
    files.save('Basics', { exercise: 'binary', part: 1, text: 'second' });
    files.save('Basics', { exercise: 'nandb', completed: true });
    const { answers, completed } = createAnswerFiles(dir, book).load('Basics');
    assert.deepEqual(answers, { binary: { 0: 'first ∀', 1: 'second' } });
    assert.deepEqual(completed, { nandb: true });
    assert.deepEqual(files.load('Logic'), { answers: {}, completed: {} });
  });

  it('can take back a completion', () => {
    files.save('Basics', { exercise: 'nandb', completed: true });
    files.save('Basics', { exercise: 'nandb', completed: false });
    assert.deepEqual(files.load('Basics').completed, {});
  });

  it('refuses names that are not in the book', () => {
    for (const [chapter, change] of [
      ['../evil', { exercise: 'nandb', part: 0, text: '' }],
      ['Basics', { exercise: '__proto__', part: 0, text: '' }],
      ['Basics', { exercise: 'nandb', part: 1, text: '' }],
      ['Basics', { exercise: 'nandb', part: 'length', text: '' }],
      ['Basics', { exercise: 'nandb' }],
    ]) assert.throws(() => files.save(chapter, change), RangeError);
    assert.deepEqual(readdirSync(dir), []);
  });

  it('does not overwrite a file it cannot read', () => {
    writeFileSync(join(dir, 'Basics.json'), '{ broken');
    assert.throws(() => files.save('Basics', { exercise: 'nandb', part: 0, text: 'x' }));
    assert.equal(readFileSync(join(dir, 'Basics.json'), 'utf8'), '{ broken');
  });
});

describe('import from the browser', () => {
  it('reads every older form', () => {
    files.importBrowserStorage({
      'sf:v2:Logic:nandb:0': 'logic',
      'sf:v2:status:Logic:nandb': 'completed',
      'sf:v2:status:Basics:nandb': 'admitted',
      'sf:v2:claimed:nandb': 'Basics',
      'sf:unknown:nandb': 'Definition nandb (a b : bool) := true.',
      'sf:unknown:binary': 'Fixpoint incr (m : bin) : bin := m.',
      'sf:v2:Gone:nandb:0': 'no such chapter',
    });
    assert.deepEqual(files.load('Logic'), { answers: { nandb: { 0: 'logic' } }, completed: { nandb: true } });
    assert.deepEqual(files.load('Basics'), {
      answers: {
        nandb: { 0: 'Definition nandb (a b : bool) := true.' },
        binary: { 1: 'Fixpoint incr (m : bin) : bin := m.' },
      },
      completed: {},
    });
  });

  it('moves an answer to the exercise it is really for', () => {
    files.importBrowserStorage({
      'sf:v2:Basics:nandb:0': 'Inductive bin : Type := | Z | B.',
      'sf:v2:Basics:nandb:3': 'Fixpoint incr (m:bin) : bin := m.',
    });
    assert.deepEqual(files.load('Basics').answers, {
      binary: { 0: 'Inductive bin : Type := | Z | B.', 1: 'Fixpoint incr (m:bin) : bin := m.' },
    });
  });

  it('keeps an answer that declares nothing known', () => {
    files.importBrowserStorage({ 'sf:v2:Basics:nandb:0': '(* notes *)' });
    assert.equal(files.load('Basics').answers.nandb[0], '(* notes *)');
  });

  it('prefers a newer form over the oldest', () => {
    files.importBrowserStorage({ 'sf:unknown:nandb': 'Definition nandb := 1.', 'sf:v2:Basics:nandb:0': 'newer' });
    assert.equal(files.load('Basics').answers.nandb[0], 'newer');
  });

  it('keeps the answer already here unless only the other was completed', () => {
    files.save('Basics', { exercise: 'nandb', part: 0, text: 'here' });
    files.importBrowserStorage({ 'sf:v2:Basics:nandb:0': 'there' });
    assert.equal(files.load('Basics').answers.nandb[0], 'here');
    files.importBrowserStorage({ 'sf:v2:Basics:nandb:0': 'done', 'sf:v2:status:Basics:nandb': 'completed' });
    assert.equal(files.load('Basics').answers.nandb[0], 'done');
  });

  it('keeps a copy of everything it was given', () => {
    const entries = { 'sf:unknown:mystery': 'who knows' };
    files.importBrowserStorage(entries);
    const [copy] = readdirSync(join(dir, 'imported'));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'imported', copy), 'utf8')), entries);
  });
});

describe('the real book', () => {
  it('loads, with exercise names unique within a chapter', () => {
    const real = loadBook(join(import.meta.dirname, '..', 'chapters', 'lf'));
    assert.equal(real.size, 21);
    assert.equal(real.get('Basics').get('nandb').length, 1);
  });
});
