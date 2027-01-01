// Commits a backup folder that is a git repository, and pushes it.

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const DELAY_MS = 5 * 60_000; // one commit for a stretch of typing, not one per key
const GIT_TIMEOUT_MS = 60_000;
// Nobody is there to answer, so fail instead of asking for a login.
const ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };

export const isRepo = dir => existsSync(join(dir, '.git'));

// Pushes to the branch's upstream. Never forces: if the remote has commits this
// folder lacks, that counts as a failure for the user to look at.
export function createRepoSync(dir, { delayMs = DELAY_MS } = {}) {
  let timer = null;
  let hasFailed = false;
  let last = Promise.resolve();

  const git = (...args) => run('git', ['-C', dir, ...args], { env: ENV, timeout: GIT_TIMEOUT_MS, windowsHide: true });

  async function commitAndPush() {
    try {
      await git('add', '--all');
      const { stdout } = await git('status', '--porcelain');
      if (stdout) await git('commit', '--quiet', '-m', 'chore: back up answers');
      await git('push', '--quiet'); // also sends commits an earlier push could not
      hasFailed = false;
    } catch (err) {
      if (!hasFailed) console.error(`Could not push ${dir}:`, err.stderr || err.message);
      hasFailed = true;
      changed(); // try again later
    }
  }

  function syncNow() {
    clearTimeout(timer);
    timer = null;
    last = last.then(commitAndPush);
    return last;
  }

  function changed() {
    timer ??= setTimeout(syncNow, delayMs).unref();
  }

  return { dir, changed, syncNow, hasFailed: () => hasFailed };
}
