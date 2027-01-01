// Starts the real server on a spare port and talks to it as a browser would.
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const PORT = 3199;
const URL_BASE = `http://127.0.0.1:${PORT}`;
let server;
let cookie;

const post = body => fetch(`${URL_BASE}/login`, { method: 'POST', body, redirect: 'manual' });

before(async () => {
  server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, SF_PORT: PORT, SF_PASSWORD: 'server-test' },
  });
  for await (const chunk of server.stdout) if (String(chunk).includes('listening')) break;
  cookie = (await post(new URLSearchParams({ password: 'server-test' }))).headers.get('set-cookie').split(';')[0];
});

after(() => server.kill());

describe('server', () => {
  it('survives an oversized login body', async () => {
    assert.equal((await post('a'.repeat(6000))).status, 413);
    assert.equal((await fetch(`${URL_BASE}/login`)).status, 200);
  });

  it('renews a login, and reports a missing one', async () => {
    const renewed = await fetch(`${URL_BASE}/api/session`, { headers: { cookie } });
    assert.equal(renewed.status, 204);
    assert.ok(renewed.headers.get('set-cookie').startsWith(cookie));
    assert.equal((await fetch(`${URL_BASE}/api/session`)).status, 401);
  });

  it('refuses a connection without a login', async () => {
    const [err] = await once(new WebSocket(`ws://127.0.0.1:${PORT}`), 'error');
    assert.match(err.message, /401/);
  });

  it('runs sentences over a connection and restarts on request', async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`, { headers: { cookie } });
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
