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

const connect = (options = { origin: URL_BASE }) => new WebSocket(`ws://127.0.0.1:${PORT}`, options);

before(async () => {
  server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
    env: { ...process.env, SF_PORT: PORT },
  });
  for await (const chunk of server.stdout) if (String(chunk).includes('listening')) break;
});

after(() => server.kill());

describe('server', () => {
  it('serves the site on this PC without a login', async () => {
    assert.equal((await fetch(URL_BASE)).status, 200);
    assert.equal((await fetch(`${URL_BASE}/api/session`)).status, 204);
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

  it('runs sentences over a connection and restarts on request', async () => {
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
