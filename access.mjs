// Decides which requests may use the site. There is no login of our own:
//   - on this PC (localhost), any page this server sent is trusted;
//   - through the tunnel, Cloudflare Access must have signed the request.
//
// Rocq can write files, so other websites open in the browser must not reach it
// through localhost. That is what the Host and Origin checks prevent.

import { createPublicKey, verify } from 'node:crypto';

const CLOCK_SKEW_S = 60;
const KEY_REFRESH_MS = 60 * 1000;
// cloudflared adds these to everything it forwards.
const TUNNEL_HEADERS = ['cf-connecting-ip', 'cf-ray', 'cf-access-jwt-assertion'];

// Resolves with null when the request may proceed, otherwise { status, message }.
// `publicHost`, `teamDomain` and `audience` describe the Cloudflare Access
// application; without them the tunnel is refused.
export function createGatekeeper({ port, publicHost, teamDomain, audience, loadKeys = fetchKeys }) {
  const localHosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
  const isConfigured = Boolean(publicHost && teamDomain && audience);
  const issuer = `https://${teamDomain}`;
  const findKey = createKeyStore(() => loadKeys(issuer));

  return async function check(req) {
    const { host, origin } = req.headers;
    const isTunnelled = TUNNEL_HEADERS.some(name => name in req.headers);

    if (!isTunnelled && localHosts.has(host)) {
      return originProblem(req, origin, `http://${host}`);
    }
    if (!isConfigured) return refuse('Cloudflare Access is not configured in .env');
    if (host !== publicHost) return refuse('Unknown host');

    const token = req.headers['cf-access-jwt-assertion'] ?? accessCookie(req);
    if (!token) return refuse('Not signed in through Cloudflare Access');
    try {
      const problem = await tokenProblem(token, { issuer, audience, findKey });
      if (problem) return refuse(problem);
    } catch (err) {
      console.error('Could not check a Cloudflare login:', err.message);
      return { status: 503, message: 'Could not reach Cloudflare to check the login' };
    }
    return originProblem(req, origin, `https://${publicHost}`);
  };
}

const refuse = message => ({ status: 403, message });

// Browsers always send Origin with a WebSocket or a change, and pages cannot fake it.
function originProblem(req, origin, expected) {
  const isRead = (req.method === 'GET' || req.method === 'HEAD') && !req.headers.upgrade;
  return isRead || origin === expected ? null : refuse('Request came from another site');
}

function accessCookie(req) {
  return req.headers.cookie?.match(/(?:^|;\s*)CF_Authorization=([^;]+)/)?.[1];
}

// Returns what is wrong with the token, or null if it is a current login to our
// application. https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/validating-json/
async function tokenProblem(token, { issuer, audience, findKey }) {
  const [header, payload, signature] = token.split('.');
  const { alg, kid } = decodePart(header) ?? {};
  const claims = decodePart(payload);
  if (alg !== 'RS256' || !claims || !signature) return 'Malformed login';

  const key = await findKey(kid);
  const isGenuine = key && verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url'));
  if (!isGenuine) return 'Login was not signed by Cloudflare';

  const now = Date.now() / 1000;
  if (claims.iss !== issuer || ![claims.aud].flat().includes(audience)) return 'Login is for another application';
  if (!(claims.exp > now - CLOCK_SKEW_S) || claims.nbf > now + CLOCK_SKEW_S) return 'Login has expired';
  return null;
}

function decodePart(part) {
  try {
    return JSON.parse(Buffer.from(part ?? '', 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

// Cloudflare replaces its keys every few weeks, so an unknown one means: look
// again, but not more than once a minute or forged tokens could flood it.
function createKeyStore(load) {
  let keys = new Map();
  let loadedAt = -Infinity;
  let loading = null;

  return async function findKey(kid) {
    if (!keys.has(kid) && (loading || Date.now() - loadedAt > KEY_REFRESH_MS)) {
      loading ??= load().finally(() => { loading = null; });
      const jwks = await loading;
      keys = new Map(jwks.map(jwk => [jwk.kid, createPublicKey({ key: jwk, format: 'jwk' })]));
      loadedAt = Date.now();
    }
    return keys.get(kid);
  };
}

async function fetchKeys(issuer) {
  const response = await fetch(`${issuer}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()).keys;
}
