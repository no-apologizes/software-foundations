import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { delimiter, join, extname } from 'node:path';
import { createGatekeeper } from './access.mjs';
import { createBackups } from './answer-backups.mjs';
import { createAnswerFiles } from './answer-files.mjs';
import { createRepoSync, isRepo } from './answer-repo.mjs';
import { createApi } from './api.mjs';
import { loadBook } from './book.mjs';
import { HttpError } from './http-error.mjs';
import { attach, setBridge } from './ws-handler.mjs';

const PORT = parseInt(process.env.SF_PORT || '3000', 10);
// Loopback only: cloudflared runs on this machine, so nothing else needs access.
const HOST = '127.0.0.1';

const checkAccess = createGatekeeper({
  port: PORT,
  publicHost: process.env.SF_PUBLIC_HOST,
  teamDomain: process.env.CF_TEAM_DOMAIN,
  audience: process.env.CF_ACCESS_AUD,
});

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

// --- Router ---

const publicDir = join(import.meta.dirname, 'public');
const chaptersDir = join(import.meta.dirname, 'chapters');
const answersDir = process.env.SF_ANSWERS_DIR || join(import.meta.dirname, 'answers');
const backupDirs = (process.env.SF_BACKUP_DIRS || '').split(delimiter).map(dir => dir.trim()).filter(Boolean);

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

  // No other site may show this one in a frame and trick clicks out of it.
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const refusal = await checkAccess(req);
  if (refusal) throw new HttpError(refusal.status, refusal.message);

  if (path.startsWith('/api/')) {
    await handleApi(req, res, path);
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

const { broadcast } = attach(server, checkAccess);

const backups = createBackups(answersDir, backupDirs);
const repos = backupDirs.filter(isRepo).map(dir => createRepoSync(dir));
for (const repo of repos) repo.syncNow(); // whatever the last run did not get to

function backUp(file) {
  backups.update(file);
  for (const repo of repos) repo.changed();
}

const failedBackups = () => [
  ...backups.failed(),
  ...repos.filter(repo => repo.hasFailed()).map(repo => `GitHub (from ${repo.dir})`),
];

const handleApi = createApi({
  answers: createAnswerFiles(answersDir, loadBook(join(chaptersDir, 'lf')), backUp),
  failedBackups,
  // Keeps the same chapter open on two devices in step.
  onChange: (chapter, change) => broadcast({ type: 'answer-changed', chapter, change }),
});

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
