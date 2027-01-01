import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackups } from '../answer-backups.mjs';

let root;
let source;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sf-backups-'));
  source = join(root, 'answers');
  mkdirSync(source);
});
afterEach(() => rmSync(root, { recursive: true }));

const write = (file, text) => writeFileSync(join(source, file), text);
const read = (...path) => readFileSync(join(root, ...path), 'utf8');
const backUp = (dirs, options) => createBackups(source, dirs.map(dir => join(root, dir)), options);

describe('answer backups', () => {
  it('copies what is already there, folders included', () => {
    write('Basics.json', '1');
    mkdirSync(join(source, 'imported'));
    write('imported/old.json', '2');
    assert.deepEqual(backUp(['a', 'b']).failed(), []);
    for (const dir of ['a', 'b']) {
      assert.equal(read(dir, 'Basics.json'), '1');
      assert.equal(read(dir, 'imported', 'old.json'), '2');
    }
  });

  it('keeps the last version of each day', () => {
    let day = '2027-01-01';
    const backups = backUp(['a'], { today: () => day });
    for (const [text, on] of [['1', '2027-01-01'], ['2', '2027-01-01'], ['3', '2027-01-02']]) {
      day = on;
      write('Basics.json', text);
      backups.update('Basics.json');
    }
    assert.equal(read('a', 'Basics.json'), '3');
    assert.equal(read('a', 'history', '2027-01-01', 'Basics.json'), '2');
    assert.equal(read('a', 'history', '2027-01-02', 'Basics.json'), '3');
  });

  it('reports a folder it cannot reach, still fills the others, and catches up by itself', async (t) => {
    t.mock.method(console, 'error', () => {});
    writeFileSync(join(root, 'gone'), 'a file where the folder should be');
    const backups = backUp(['gone', 'b'], { retryMs: 20 });
    write('Basics.json', '1');
    backups.update('Basics.json');
    assert.deepEqual(backups.failed(), [join(root, 'gone')]);
    assert.equal(read('b', 'Basics.json'), '1');

    rmSync(join(root, 'gone'));
    for (let i = 0; i < 50 && backups.failed().length > 0; i++) await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(backups.failed(), []);
    assert.equal(read('gone', 'Basics.json'), '1');
  });

  it('does not replace a good backup with a damaged file', (t) => {
    t.mock.method(console, 'error', () => {});
    write('Basics.json', '1');
    backUp(['a']);
    write('Basics.json', '{ broken');
    backUp(['a']);
    assert.equal(read('a', 'Basics.json'), '1');
  });

  it('refuses a folder inside the answers folder, or without a full path', () => {
    assert.throws(() => backUp(['answers']), /inside/);
    assert.throws(() => backUp(['answers/copy']), /inside/);
    assert.throws(() => createBackups(source, ['copy']), /full path/);
    assert.equal(existsSync(join(source, 'copy')), false);
  });
});
