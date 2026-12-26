// Starts both servers on empty data folders. Run: node --test tests/server.test.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const SITE = 18089;
const ADMIN = 18097;
const siteData = mkdtempSync(join(tmpdir(), 'tracker-site-'));
const adminData = mkdtempSync(join(tmpdir(), 'tracker-admin-'));
const children = [];

// node:http sends the path exactly as written; fetch() would tidy it first.
const call = (port, path, { method = 'GET', headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d)).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject).end(body);
  });

before(async () => {
  writeFileSync(join(siteData, 'secret.json'), 'private');
  writeFileSync(join(siteData, 'data.js'), 'window.DATA = {};');
  for (const [file, port, DATA_DIR] of [['server.mjs', SITE, siteData], ['admin.mjs', ADMIN, adminData]]) {
    children.push(spawn(process.execPath, [file], { env: { ...process.env, PORT: String(port), DATA_DIR }, stdio: 'inherit' }));
    for (let i = 0; i < 50; i++) {
      try { await call(port, '/healthz'); break; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
  }
});
after(() => {
  for (const c of children) c.kill();
  for (const d of [siteData, adminData]) rmSync(d, { recursive: true, force: true });
});

test('the public page serves its files and nothing else', async () => {
  assert.equal((await call(SITE, '/')).status, 200);
  assert.match((await call(SITE, '/data.js')).text, /window\.DATA/);
  for (const p of ['/secret.json', '/config.json', '/../server.mjs', '/%2e%2e/server.mjs', '/..%2fserver.mjs', '/..%5cserver.mjs', '/%2e%2e/lib/config.mjs']) {
    const res = await call(SITE, p);
    assert.ok([403, 404].includes(res.status), `${p} gave ${res.status}`);
  }
  assert.equal((await call(SITE, '/', { method: 'POST' })).status, 405);
});

test('malformed addresses crash neither server', async () => {
  for (const port of [SITE, ADMIN]) {
    for (const p of ['//', '/%', '//[']) await call(port, p);
    assert.equal((await call(port, '/healthz')).status, 200);
  }
});

test('every script on the public page is allowed by its content policy', async () => {
  const page = await call(SITE, '/');
  const policy = page.headers['content-security-policy'];
  assert.match(policy, /script-src 'self' https:\/\/cdn\.jsdelivr\.net/);
  assert.doesNotMatch(policy.split('style-src')[0], /unsafe-inline/);
  assert.doesNotMatch(page.text, /<script>/);
  for (const [, src] of page.text.matchAll(/<script src="([^"]+)"/g)) assert.equal((await call(SITE, `/${src}`)).status, 200, src);
  const cdn = readFileSync('site/loader.js', 'utf8').match(/https:\/\/cdn[^']+\//)[0];
  assert.ok(policy.includes(cdn.replace(/dist\/$/, '')), 'the policy names the Chart.js version in use');
});

test('settings can be changed only from the local settings page', async () => {
  const good = { Host: 'localhost', Origin: 'http://localhost:8097', 'X-Tracker': '1', 'Content-Type': 'application/json' };
  const post = (headers, body = '{"team":"CAR"}') => call(ADMIN, '/api/config', { method: 'POST', headers, body });
  assert.equal((await call(ADMIN, '/', { headers: { Host: 'evil.example' } })).status, 403);
  for (const bad of [{ Host: 'evil.example' }, { Origin: 'https://evil.example' }, { 'X-Tracker': '' }, { 'Content-Type': 'text/plain' }]) {
    assert.equal((await post({ ...good, ...bad })).status, 403, JSON.stringify(bad));
  }
  assert.equal(existsSync(join(adminData, 'config.json')), false);
  assert.equal((await post(good, '{"team":"NOPE"}')).status, 400);
  assert.equal((await post(good, 'x'.repeat(20_000))).status, 400);
  assert.equal((await post(good)).status, 200);
  assert.equal(JSON.parse(readFileSync(join(adminData, 'config.json'))).team, 'CAR');
  assert.ok(existsSync(join(adminData, 'refresh-request')), 'a new team asks for a refresh');
});
