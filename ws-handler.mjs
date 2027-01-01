import { WebSocketServer } from 'ws';

// Fixed here rather than sent by the client: these become process arguments.
const ROCQ_FLAGS = ['-Q', '.', 'LF'];
const MAX_MESSAGE_BYTES = 1024 * 1024;

let bridgeModule = null;

export function setBridge(mod) {
  bridgeModule = mod;
}

const wsSessions = new Map();

export function attach(httpServer, validateSession) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  httpServer.on('upgrade', (req, socket, head) => {
    const cookie = req.headers.cookie || '';
    const match = cookie.match(/(?:^|;\s*)sf_session=([a-f0-9]{64})/);
    const token = match ? match[1] : null;

    if (!token || !validateSession(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    let session = null;

    ws.on('message', async (data) => {
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        safeSend(ws, { type: 'error', error: 'Invalid JSON' });
        return;
      }

      try {
        const result = await handleMessage(ws, msg, () => session, (s) => { session = s; });
        if (result !== undefined) safeSend(ws, result);
      } catch (err) {
        safeSend(ws, {
          type: 'error',
          id: msg.id,
          error: err.message,
        });
      }
    });

    ws.on('close', () => {
      if (session) {
        session.quit().catch(() => {});
        wsSessions.delete(ws);
      }
    });

    safeSend(ws, { type: 'connected' });
  });

  return wss;
}

async function handleMessage(ws, msg, getSession, setSession) {
  if (!bridgeModule) {
    return { type: 'error', id: msg.id, error: 'Bridge not loaded' };
  }

  const { type, id } = msg;

  switch (type) {
    case 'init': {
      let session = getSession();
      if (session) {
        session.removeAllListeners();
        await session.quit().catch(() => {});
      }
      session = bridgeModule.createSession(ROCQ_FLAGS);

      session.on('processed', (stateId) => {
        safeSend(ws, { type: 'processed', stateId });
      });
      session.on('errored', (stateId, message, loc) => {
        safeSend(ws, { type: 'errored', stateId, message, loc });
      });
      session.on('message', (info) => {
        safeSend(ws, { type: 'message', message: info.message });
      });
      session.on('close', (code) => {
        safeSend(ws, { type: 'status', status: 'disconnected', code });
      });

      setSession(session);
      wsSessions.set(ws, session);

      const stateId = await session.init();
      return { type: 'init', id, stateId };
    }

    case 'add': {
      const session = getSession();
      if (!session) return { type: 'error', id, error: 'No session' };
      const stateId = await session.add(msg.sentence);
      return { type: 'added', id, stateId };
    }

    case 'editAt': {
      const session = getSession();
      if (!session) return { type: 'error', id, error: 'No session' };
      await session.editAt(msg.stateId);
      return { type: 'editAt', id, stateId: msg.stateId };
    }

    case 'goal': {
      const session = getSession();
      if (!session) return { type: 'error', id, error: 'No session' };
      const goals = await session.goal();
      return { type: 'goal', id, goals };
    }

    case 'step': {
      const session = getSession();
      if (!session) return { type: 'error', id, error: 'No session' };
      const result = await session.step(msg.sentence);
      return { type: 'stepped', id, stateId: result.stateId, goals: result.goals };
    }

    case 'back': {
      const session = getSession();
      if (!session) return { type: 'error', id, error: 'No session' };
      const result = await session.back();
      return { type: 'backed', id, stateId: result.stateId, goals: result.goals };
    }

    case 'runTo': {
      const session = getSession();
      if (!session) return { type: 'error', id, error: 'No session' };
      const result = await session.runTo(msg.sentences);
      const lastId = result.stateIds[result.stateIds.length - 1] ?? null;
      return { type: 'ranTo', id, stateId: lastId, goals: result.goals };
    }

    case 'query': {
      const session = getSession();
      if (!session) return { type: 'error', id, error: 'No session' };
      const result = await session.query(msg.query, msg.stateId);
      return { type: 'query', id, result };
    }

    case 'quit': {
      const session = getSession();
      if (session) {
        await session.quit().catch(() => {});
        setSession(null);
        wsSessions.delete(ws);
      }
      return { type: 'quit', id };
    }

    default:
      return { type: 'error', id, error: `Unknown message type: ${type}` };
  }
}

function safeSend(ws, msg) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(msg));
  }
}
