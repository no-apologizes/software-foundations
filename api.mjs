// The JSON API under /api/. Access has been checked before these run.

import { HttpError } from './http-error.mjs';

const MAX_ANSWER_BYTES = 1024 * 1024;
const MAX_IMPORT_BYTES = 32 * 1024 * 1024; // browsers hold at most about 10 MB

// `onChange(chapter, change)` is called after each saved answer.
// `failedBackups()` lists the places that are missing some of them.
export function createApi({ answers, failedBackups, onChange }) {
  return async function handle(req, res, path) {
    const route = `${req.method} ${path}`;
    const chapter = path.match(/^\/api\/answers\/(\w+)$/)?.[1];

    // Lets an open page tell an expired Cloudflare login from a stopped server.
    if (route === 'GET /api/session') return sendJson(res, 200, {});

    if (route === 'POST /api/import') {
      const entries = await readJson(req, MAX_IMPORT_BYTES);
      answers.importBrowserStorage(entries);
      return sendJson(res, 200, {});
    }
    if (chapter && req.method === 'GET') {
      return sendJson(res, 200, orBadRequest(() => answers.load(chapter)));
    }
    if (chapter && req.method === 'PUT') {
      const change = await readJson(req, MAX_ANSWER_BYTES);
      orBadRequest(() => answers.save(chapter, change));
      onChange(chapter, change);
      return sendJson(res, 200, { failedBackups: failedBackups() });
    }
    throw new HttpError(404, 'Not found');
  };
}

// The store throws RangeError for names that are not in the book.
function orBadRequest(action) {
  try {
    return action();
  } catch (err) {
    throw err instanceof RangeError ? new HttpError(400, err.message) : err;
  }
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readJson(req, limit) {
  const body = await readBody(req, limit);
  let value;
  try {
    value = JSON.parse(body.toString('utf8'));
  } catch {
    throw new HttpError(400, 'Not valid JSON');
  }
  if (value === null || typeof value !== 'object') throw new HttpError(400, 'Expected an object');
  return value;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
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
