// Connection to the server's Rocq session: requests, reconnection, login renewal.

const REQUEST_TIMEOUT_MS = 60 * 1000;
const RECONNECT_MS = [1000, 3000, 10000];
const RENEW_LOGIN_MS = 5 * 60 * 1000;

// Callbacks:
//   onConnection(state)  'connected', 'disconnected' or 'logged-out'
//   onRocqStopped(reason) the Rocq process ended; 'idle' or 'exited'
export function connectRocq({ onConnection, onRocqStopped }) {
  const pending = new Map(); // id → { resolve, reject, timer }
  let socket = null;
  let nextId = 1;
  let failures = 0;

  function open() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${location.host}/`);

    ws.addEventListener('open', () => {
      socket = ws;
      failures = 0;
      onConnection('connected');
    });
    ws.addEventListener('message', event => receive(JSON.parse(event.data)));
    ws.addEventListener('close', () => {
      socket = null;
      for (const id of [...pending.keys()]) settle(id, 'reject', new Error('Connection lost'));
      onRocqStopped('disconnected');
      reconnect();
    });
  }

  async function reconnect() {
    // A refused upgrade looks like any other failure to the browser, so ask
    // the server whether the login is the problem.
    if (await renewLogin() === 401) {
      onConnection('logged-out');
      return;
    }
    onConnection('disconnected');
    setTimeout(open, RECONNECT_MS[Math.min(failures++, RECONNECT_MS.length - 1)]);
  }

  function receive(message) {
    if (message.type === 'reply') settle(message.id, 'resolve', message.result);
    else if (message.type === 'failure') settle(message.id, 'reject', new Error(message.error));
    else if (message.type === 'rocq-stopped') onRocqStopped(message.reason);
  }

  function settle(id, outcome, value) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    clearTimeout(entry.timer);
    entry[outcome](value);
  }

  function request(type, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!socket) throw new Error('Not connected');
      const id = nextId++;
      const timer = setTimeout(
        () => settle(id, 'reject', new Error('Rocq took longer than a minute, so it will restart on the next run')),
        REQUEST_TIMEOUT_MS,
      );
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ type, id, ...payload }));
    });
  }

  setInterval(renewLogin, RENEW_LOGIN_MS);
  open();
  return { request };
}

// Extends the login cookie. Returns the HTTP status, or null when unreachable.
async function renewLogin() {
  try {
    const response = await fetch('/api/session', { cache: 'no-store', redirect: 'manual' });
    // Cloudflare Access answers an expired login with a redirect to its own page.
    return response.type === 'opaqueredirect' ? 401 : response.status;
  } catch {
    return null;
  }
}
