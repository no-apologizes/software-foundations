import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRepoSync, isRepo } from '../answer-repo.mjs';

let root;
let remote;
let dir;
const git = (where, ...args) => execFileSync('git', ['-C', where, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
const setIdentity = (repo) => {
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'user.email', 'test@example.org');
};
const write = text => writeFileSync(join(dir, 'Basics.json'), text);
const pushed = () => git(remote, 'show', 'main:Basics.json');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'sf-repo-'));
  [remote, dir] = [join(root, 'remote.git'), join(root, 'backup')];
  git(root, 'init', '--quiet', '--bare', '-b', 'main', remote);
  git(root, 'init', '--quiet', '-b', 'main', dir);
  setIdentity(dir);
  git(dir, 'remote', 'add', 'origin', remote);
  git(dir, 'commit', '--quiet', '--allow-empty', '-m', 'start');
  git(dir, 'push', '--quiet', '-u', 'origin', 'main');
});
afterEach(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

describe('answer repository', () => {
  it('recognises a repository', () => {
    assert.equal(isRepo(dir), true);
    assert.equal(isRepo(root), false);
  });

  it('commits and pushes, but not when nothing changed', async () => {
    const repo = createRepoSync(dir);
    write('1');
    await repo.syncNow();
    await repo.syncNow();
    assert.equal(pushed(), '1');
    assert.equal(git(remote, 'rev-list', '--count', 'main'), '2');
    assert.equal(repo.hasFailed(), false);
  });

  it('gathers changes into one commit', async () => {
    const repo = createRepoSync(dir, { delayMs: 50 });
    for (const text of ['1', '2', '3']) {
      write(text);
      repo.changed();
    }
    // The timer does not keep the process alive, so wait with one that does.
    for (let i = 0; i < 100 && git(remote, 'rev-list', '--count', 'main') === '1'; i++) {
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(pushed(), '3');
    assert.equal(git(remote, 'rev-list', '--count', 'main'), '2');
  });

  it('keeps the commit when a push fails, and sends it later', async (t) => {
    t.mock.method(console, 'error', () => {});
    const repo = createRepoSync(dir);
    renameSync(remote, `${remote}.away`);
    write('offline');
    await repo.syncNow();
    assert.equal(repo.hasFailed(), true);

    renameSync(`${remote}.away`, remote);
    await repo.syncNow();
    assert.equal(repo.hasFailed(), false);
    assert.equal(pushed(), 'offline');
  });

  it('never overwrites commits made elsewhere', async (t) => {
    t.mock.method(console, 'error', () => {});
    const other = join(root, 'other');
    git(root, 'clone', '--quiet', remote, other);
    setIdentity(other);
    writeFileSync(join(other, 'Basics.json'), 'elsewhere');
    git(other, 'add', '--all');
    git(other, 'commit', '--quiet', '-m', 'elsewhere');
    git(other, 'push', '--quiet');

    const repo = createRepoSync(dir);
    write('here');
    await repo.syncNow();
    assert.equal(repo.hasFailed(), true);
    assert.equal(pushed(), 'elsewhere');
  });
});
