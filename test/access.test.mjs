import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createGatekeeper } from '../access.mjs';

const HOST = 'rocq.example.org';
const TEAM = 'team.example.com';
const ours = generateKeyPairSync('rsa', { modulusLength: 2048 });
const theirs = generateKeyPairSync('rsa', { modulusLength: 2048 });

const loadKeys = async () => [{ ...ours.publicKey.export({ format: 'jwk' }), kid: 'k1' }];
const config = { port: 3000, publicHost: HOST, teamDomain: TEAM, audience: 'app', loadKeys };
const check = createGatekeeper(config);

const now = Math.floor(Date.now() / 1000);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');

function login({ claims = {}, header = {}, key = ours.privateKey } = {}) {
  const body = `${encode({ alg: 'RS256', kid: 'k1', ...header })}.` +
    encode({ iss: `https://${TEAM}`, aud: ['app'], exp: now + 600, nbf: now, ...claims });
  return `${body}.${sign('RSA-SHA256', Buffer.from(body), key).toString('base64url')}`;
}

const local = (headers = {}, method = 'GET') => check({ method, headers: { host: 'localhost:3000', ...headers } });
const tunnel = (token, headers = {}, method = 'GET') => check({
  method,
  headers: { host: HOST, 'cf-ray': 'x', ...(token && { 'cf-access-jwt-assertion': token }), ...headers },
});

describe('on this PC', () => {
  it('needs no login', async () => {
    assert.equal(await local(), null);
    assert.equal(await local({ origin: 'http://localhost:3000' }, 'PUT'), null);
    assert.equal(await local({ origin: 'http://localhost:3000', upgrade: 'websocket' }), null);
  });

  it('refuses other websites', async () => {
    for (const origin of ['https://evil.example', 'http://localhost:4000', 'null', undefined]) {
      assert.equal((await local({ origin, upgrade: 'websocket' })).status, 403);
      assert.equal((await local({ origin }, 'PUT')).status, 403);
    }
  });

  it('refuses a name that was pointed at this PC', async () => {
    assert.equal((await local({ host: 'evil.example:3000' })).status, 403);
  });
});

describe('through the tunnel', () => {
  it('accepts a Cloudflare login, in the header or the cookie', async () => {
    assert.equal(await tunnel(login()), null);
    assert.equal(await tunnel(null, { cookie: `a=b; CF_Authorization=${login()}` }), null);
  });

  it('refuses a missing, forged, expired or misdirected login', async () => {
    const bad = {
      missing: null,
      garbage: 'a.b.c',
      forged: login({ key: theirs.privateKey }),
      unsigned: login({ header: { alg: 'none' } }),
      'unknown key': login({ header: { kid: 'k2' } }),
      expired: login({ claims: { exp: now - 600 } }),
      'without expiry': login({ claims: { exp: undefined } }),
      'other app': login({ claims: { aud: ['other'] } }),
      'other team': login({ claims: { iss: 'https://other.example.com' } }),
    };
    for (const [name, token] of Object.entries(bad)) assert.equal((await tunnel(token))?.status, 403, name);
  });

  it('does not count as local when it claims to be localhost', async () => {
    assert.equal((await tunnel(null, { host: 'localhost:3000' })).status, 403);
  });

  it('refuses other websites even when signed in', async () => {
    assert.equal((await tunnel(login(), { origin: 'https://evil.example', upgrade: 'websocket' })).status, 403);
    assert.equal(await tunnel(login(), { origin: `https://${HOST}`, upgrade: 'websocket' }), null);
  });

  it('is closed when Cloudflare Access is not configured or unreachable', async () => {
    const req = { method: 'GET', headers: { host: HOST, 'cf-ray': 'x', 'cf-access-jwt-assertion': login() } };
    assert.equal((await createGatekeeper({ port: 3000 })(req)).status, 403);
    const offline = createGatekeeper({ ...config, loadKeys: async () => { throw new Error('offline'); } });
    assert.equal((await offline(req)).status, 503);
  });
});
