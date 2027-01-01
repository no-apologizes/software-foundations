// Starts the real server on a spare port and talks to it as a browser would.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { needsRocq } from './needs-rocq.mjs';

const PORT = 3199;
const URL_BASE = `http://127.0.0.1:${PORT}`;
const root = mkdtempSync(join(tmpdir(), 'sf-server-'));
const backupDirs = [join(root, 'backup 1'), join(root, 'backup 2')];
let server;

const connect = (options = { origin: URL_BASE }) => new WebSocket(`ws://127.0.0.1:${PORT}`, options);

before(async () => {
  server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, SF_PORT: PORT, SF_ANSWERS_DIR: join(root, 'answers'), SF_BACKUP_DIRS: backupDirs.join(delimiter) },
  });
  for await (const chunk of server.stdout) if (String(chunk).includes('listening')) break;
});

after(async () => {
  server.kill();
  await once(server, 'exit');
  rmSync(root, { recursive: true });
});

describe('server', () => {
  it('serves the site on this PC without a login', async () => {
    assert.equal((await fetch(URL_BASE)).status, 200);
    assert.equal((await fetch(`${URL_BASE}/api/session`)).status, 200);
  });

  it('refuses tunnel requests that Cloudflare did not sign', async () => {
    for (const path of ['/', '/editor.mjs', '/chapters/lf/_index.json', '/api/session']) {
      assert.equal((await fetch(URL_BASE + path, { headers: { 'cf-ray': 'x' } })).status, 403);
    }
  });

  it('refuses connections from other websites', async () => {
    for (const options of [{}, { origin: 'https://evil.example' }]) {
      const [err] = await once(connect(options), 'error');
      assert.match(err.message, /403/);
    }
  });

  it('saves answers and tells other open pages', async () => {
    const url = `${URL_BASE}/api/answers/Basics`;
    const put = (body, headers) => fetch(url, { method: 'PUT', body, headers: { origin: URL_BASE, ...headers } });
    const change = { exercise: 'nandb', part: 0, text: 'mine' };

    const other = connect();
    await once(other, 'open');
    const heard = once(other, 'message');
    const reply = await put(JSON.stringify(change));
    assert.equal(reply.status, 200);
    assert.deepEqual(await reply.json(), { failedBackups: [] });
    assert.deepEqual(JSON.parse((await heard)[0]), { type: 'answer-changed', chapter: 'Basics', change });
    other.close();

    assert.equal((await (await fetch(url)).json()).answers.nandb[0], 'mine');
    for (const dir of backupDirs) {
      assert.equal(JSON.parse(readFileSync(join(dir, 'Basics.json'), 'utf8')).answers.nandb[0], 'mine');
    }
    assert.equal((await put(JSON.stringify(change), { origin: 'https://evil.example' })).status, 403);
    assert.equal((await put('not json')).status, 400);
    assert.equal((await put('"' + 'a'.repeat(2 ** 20) + '"')).status, 413);
    assert.equal((await fetch(`${URL_BASE}/api/answers/Nope`)).status, 400);
    assert.equal((await fetch(`${URL_BASE}/answers/Basics.json`)).status, 404);
  });

  it('runs sentences over a connection and restarts on request', needsRocq, async () => {
    const ws = connect();
    await once(ws, 'open');
    const ask = async (message) => {
      ws.send(JSON.stringify({ id: 1, ...message }));
      return JSON.parse((await once(ws, 'message'))[0]);
    };
    assert.match((await ask({ type: 'run', sentences: [] })).error, /not running/);
    for (let i = 0; i < 2; i++) {
      await ask({ type: 'init' });
      const reply = await ask({ type: 'run', sentences: ['From LF Require Import Basics.', 'Definition a := 1.'] });
      assert.equal(reply.result.accepted, 2);
    }
    ws.close();
  });
});
