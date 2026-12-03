// Configuration page. Publish it on 127.0.0.1 only (see compose.yaml) and never route it through a tunnel.
// Extra defenses: requests must carry a localhost Host header (blocks DNS rebinding), and every POST must be
// JSON with the X-Tracker header and a localhost Origin (blocks cross-site form posts).
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, CONFIG_FILE, STATUS_FILE, REFRESH_FLAG, TEAMS, readConfig, readJson, validate, writeJsonAtomic } from './lib/config.mjs';

const PORT = Number(process.env.PORT) || 8095;
// Outside Docker this listens on 127.0.0.1 only. In Docker, BIND=0.0.0.0 and compose.yaml publishes it on 127.0.0.1.
const BIND = process.env.BIND || '127.0.0.1';
const SITE_URL = process.env.SITE_URL || '';
const ADMIN = join(ROOT, 'admin');
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  '/admin.css': ['admin.css', 'text/css; charset=utf-8'],
  '/theme.js': ['../site/theme.js', 'text/javascript; charset=utf-8'],
};
const HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' https://assets.nhle.com; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
};

const hostOf = (value) => {
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return '';
  }
};
const send = (res, code, body, type = 'application/json') =>
  res.writeHead(code, { ...HEADERS, 'Content-Type': type }).end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > 16 * 1024) throw new Error('too large');
    chunks.push(c);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

createServer(async (req, res) => {
  if (!LOCAL_HOSTS.has(hostOf(req.headers.host ?? ''))) return send(res, 403, { error: 'Open this page at http://localhost.' });
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'GET') {
    if (url.pathname === '/healthz') return send(res, 200, 'ok', 'text/plain');
    if (FILES[url.pathname]) {
      const [file, type] = FILES[url.pathname];
      return send(res, 200, await readFile(join(ADMIN, file)), type);
    }
    if (url.pathname === '/api/state') {
      return send(res, 200, { config: readConfig(), status: readJson(STATUS_FILE, {}), teams: TEAMS.map(({ abbrev, name, colors }) => ({ abbrev, name, colors })), siteUrl: SITE_URL });
    }
    return send(res, 404, { error: 'Not found' });
  }

  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (req.headers['x-tracker'] !== '1' || !origin || !LOCAL_HOSTS.has(hostOf(origin)) || !/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
      return send(res, 403, { error: 'Forbidden' });
    }
    let body;
    try {
      body = await readBody(req);
    } catch {
      return send(res, 400, { error: 'Invalid JSON' });
    }
    if (url.pathname === '/api/config') {
      const { config, errors } = validate(body);
      if (errors) return send(res, 400, { errors });
      writeJsonAtomic(CONFIG_FILE, config);
      return send(res, 200, { config });
    }
    if (url.pathname === '/api/refresh') {
      if (!readConfig().team) return send(res, 400, { errors: ['Pick a team and save first.'] });
      await writeFile(REFRESH_FLAG, new Date().toISOString());
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  }
  return send(res, 405, { error: 'Method not allowed' });
}).listen(PORT, BIND, () => console.log(`Configuration page on ${BIND}:${PORT}`));
