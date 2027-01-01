import { WebSocketServer } from 'ws';

const MAX_MESSAGE_BYTES = 1024 * 1024;
// Cloudflare drops connections that stay silent for 100 seconds.
const PING_INTERVAL_MS = 30 * 1000;

let bridgeModule = null;

export function setBridge(mod) {
  bridgeModule = mod;
}

// `checkAccess(req)` resolves with null if the connection is allowed.
export function attach(httpServer, checkAccess) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  httpServer.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => {}); // the browser may leave while access is checked
    const refusal = await checkAccess(req);
    if (refusal) {
      socket.end(`HTTP/1.1 ${refusal.status} Refused\r\n\r\n`);
      return;
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });

  wss.on('connection', handleConnection);

  setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.answeredPing) {
        ws.terminate();
        continue;
      }
      ws.answeredPing = false;
      ws.ping();
    }
  }, PING_INTERVAL_MS).unref();

  return {
    broadcast(message) {
      for (const ws of wss.clients) send(ws, message);
    },
  };
}

// Each browser connection owns at most one Rocq session.
function handleConnection(ws) {
  let session = null;

  ws.answeredPing = true;
  ws.on('pong', () => { ws.answeredPing = true; });
  ws.on('error', err => console.error('WebSocket error:', err.message));
  ws.on('close', () => closeSession());

  async function closeSession() {
    const old = session;
    session = null;
    await old?.quit();
  }

  async function startSession() {
    await closeSession();
    if (!bridgeModule) throw new Error('Rocq bridge is not loaded');
    const started = bridgeModule.createSession();
    session = started;
    started.on('close', ({ reason }) => {
      if (session !== started) return; // replaced on purpose, nothing to report
      session = null;
      send(ws, { type: 'rocq-stopped', reason });
    });
    await started.init();
  }

  async function handleRequest({ type, ...payload }) {
    if (type === 'init') {
      await startSession();
      return {};
    }
    if (!session) throw new Error('Rocq is not running');
    switch (type) {
      case 'run': return session.run(payload.sentences);
      case 'rewind': return session.rewind(payload.count);
      case 'interrupt': return session.interrupt();
      case 'query': return { output: await session.query(payload.query) };
      default: throw new Error(`Unknown request: ${type}`);
    }
  }

  ws.on('message', async (data) => {
    let id;
    try {
      const message = JSON.parse(data.toString('utf8'));
      id = message.id;
      send(ws, { type: 'reply', id, result: await handleRequest(message) });
    } catch (err) {
      send(ws, { type: 'failure', id, error: err.message });
    }
  });
}

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}
