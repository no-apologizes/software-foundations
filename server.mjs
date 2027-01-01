import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { attach, setBridge } from './ws-handler.mjs';

const PORT = parseInt(process.env.SF_PORT || '3000', 10);
// Loopback only: cloudflared runs on this machine, so nothing else needs access.
const HOST = '127.0.0.1';
const PASSWORD = process.env.SF_PASSWORD;
if (!PASSWORD) {
  console.error('SF_PASSWORD environment variable is required.');
  process.exit(1);
}
const PASSWORD_BUF = Buffer.from(PASSWORD, 'utf8');

const SESSION_TTL = 15 * 60 * 1000;
const RATE_WINDOW = 15 * 60 * 1000;
const RATE_MAX = 5;

// --- Session store ---

const sessions = new Map();

function createSession() {
  const token = randomBytes(32).toString('hex');
  sessions.set(token, { created: Date.now(), lastSeen: Date.now() });
  return token;
}

function validateSession(token) {
  const s = sessions.get(token);
  if (!s) return false;
  if (Date.now() - s.lastSeen > SESSION_TTL) {
    sessions.delete(token);
    return false;
  }
  s.lastSeen = Date.now();
  return true;
}

function getSessionToken(req) {
  const cookie = req.headers.cookie || '';
  const match = cookie.match(/(?:^|;\s*)sf_session=([a-f0-9]{64})/);
  return match ? match[1] : null;
}

function isLoggedIn(req) {
  const token = getSessionToken(req);
  return token !== null && validateSession(token);
}

// --- Rate limiting ---

const loginAttempts = new Map();

function checkRateLimit(ip) {
  const now = Date.now();
  let record = loginAttempts.get(ip);
  if (!record) {
    record = { attempts: [], blocked: false };
    loginAttempts.set(ip, record);
  }
  record.attempts = record.attempts.filter(t => now - t < RATE_WINDOW);
  if (record.attempts.length >= RATE_MAX) return false;
  record.attempts.push(now);
  return true;
}

// --- Static file serving ---

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(res, filePath) {
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = extname(filePath);
  const mime = MIME[ext] || 'application/octet-stream';
  const body = readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
  res.end(body);
}

// --- Body parsing ---

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'Body too large'));
        req.pause();
      } else {
        chunks.push(chunk);
      }
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// --- Client IP ---

function clientIp(req) {
  // X-Forwarded-For can be forged by the client, which would dodge the login
  // rate limit. Cloudflare always overwrites CF-Connecting-IP.
  return req.headers['cf-connecting-ip'] || req.socket.remoteAddress || 'unknown';
}

// --- Cookie helpers ---

function setSessionCookie(res, token) {
  const secure = process.env.SF_INSECURE_COOKIE ? '' : 'Secure; ';
  res.setHeader('Set-Cookie',
    `sf_session=${token}; HttpOnly; ${secure}SameSite=Strict; Path=/; Max-Age=${SESSION_TTL / 1000}`
  );
}

// --- Login page ---

function loginPage(error) {
  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Software Foundations — Login</title>
<style>
  body { font-family: system-ui, sans-serif; display: flex; justify-content: center;
         align-items: center; min-height: 100vh; margin: 0; background: #1e1e2e; color: #cdd6f4; }
  form { background: #313244; padding: 2rem; border-radius: 8px; width: 320px; }
  h1 { font-size: 1.2rem; margin: 0 0 1.5rem; }
  input { display: block; width: 100%; padding: 0.5rem; margin: 0.5rem 0 1rem;
          border: 1px solid #585b70; border-radius: 4px; background: #1e1e2e; color: #cdd6f4;
          font-size: 1rem; box-sizing: border-box; }
  button { width: 100%; padding: 0.6rem; border: none; border-radius: 4px;
           background: #89b4fa; color: #1e1e2e; font-size: 1rem; cursor: pointer; font-weight: 600; }
  button:hover { background: #74c7ec; }
  .error { color: #f38ba8; font-size: 0.85rem; margin-bottom: 0.5rem; }
</style>
</head><body>
<form method="POST" action="/login">
  <h1>Software Foundations</h1>
  ${error ? `<div class="error">${error}</div>` : ''}
  <label for="pw">Password</label>
  <input type="password" id="pw" name="password" autofocus>
  <button type="submit">Log in</button>
</form>
</body></html>`;
}

// --- Router ---

const publicDir = join(import.meta.dirname, 'public');
const chaptersDir = join(import.meta.dirname, 'chapters');

const server = createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    if (!err.status) console.error('Request failed:', err);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    const status = err.status || 500;
    res.writeHead(status, { 'Content-Type': 'text/plain', Connection: 'close' });
    res.end(err.status ? err.message : 'Internal error');
  });
});

function requestPath(req) {
  try {
    return new URL(req.url, 'http://localhost').pathname;
  } catch {
    throw new HttpError(400, 'Bad request');
  }
}

async function handleRequest(req, res) {
  const path = requestPath(req);

  // Login routes — no auth required
  if (path === '/login' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(loginPage());
    return;
  }

  if (path === '/login' && req.method === 'POST') {
    const ip = clientIp(req);
    if (!checkRateLimit(ip)) {
      res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(loginPage('Too many attempts. Try again later.'));
      return;
    }
    const body = await readBody(req, 4096);
    const params = new URLSearchParams(body.toString('utf8'));
    const attempt = params.get('password') || '';
    const attemptBuf = Buffer.from(attempt, 'utf8');

    let match = false;
    if (attemptBuf.length === PASSWORD_BUF.length) {
      match = timingSafeEqual(attemptBuf, PASSWORD_BUF);
    }

    if (match) {
      const token = createSession();
      setSessionCookie(res, token);
      res.writeHead(302, { Location: '/' });
      res.end();
    } else {
      res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(loginPage('Wrong password.'));
    }
    return;
  }

  // Everything else requires auth
  if (!isLoggedIn(req)) {
    if (path.startsWith('/api/')) throw new HttpError(401, 'Not logged in');
    res.writeHead(302, { Location: '/login' });
    res.end();
    return;
  }

  // API routes
  if (path.startsWith('/api/')) {
    // An open page calls this regularly so the login lasts while it is in use.
    if (path === '/api/session') {
      setSessionCookie(res, getSessionToken(req));
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
    return;
  }

  // Chapter data
  if (path.startsWith('/chapters/')) {
    const safePath = path.replace(/\.\./g, '').slice(1);
    serveStatic(res, join(import.meta.dirname, safePath));
    return;
  }

  // Static files
  let filePath = path === '/' ? 'index.html' : path.slice(1);
  filePath = filePath.replace(/\.\./g, '');
  serveStatic(res, join(publicDir, filePath));
}

// Clean up stale sessions periodically
setInterval(() => {
  const now = Date.now();
  for (const [token, s] of sessions) {
    if (now - s.lastSeen > SESSION_TTL) sessions.delete(token);
  }
  for (const [ip, record] of loginAttempts) {
    record.attempts = record.attempts.filter(t => now - t < RATE_WINDOW);
    if (record.attempts.length === 0) loginAttempts.delete(ip);
  }
}, 60_000);

// WebSocket upgrade — reuses HTTP auth via cookies
attach(server, isLoggedIn);

// Load bridge if available
try {
  const bridge = await import('./rocq-bridge.mjs');
  setBridge(bridge);
  console.log('Rocq bridge loaded.');
} catch (err) {
  console.log('Rocq bridge not available yet:', err.message);
}

server.listen(PORT, HOST, () => {
  console.log(`SF Web IDE listening on http://localhost:${PORT}`);
});
