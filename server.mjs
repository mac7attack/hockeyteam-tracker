// Public stats page + daily refresh scheduler.
// Serves site/ and data/data.js (GET/HEAD only; no settings routes), and runs build.mjs:
//   - every day at the hour chosen on the configuration page (or as soon as possible after, if the computer was off),
//   - right away when the team changes or the configuration page asks for a refresh.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, stat, appendFile, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { ROOT, DATA_DIR, STATUS_FILE, REFRESH_FLAG, CONFIG_FILE, readConfig, readJson, writeJsonAtomic, hourLabel } from './lib/config.mjs';

const SITE = join(ROOT, 'site');
const PORT = Number(process.env.PORT) || 8080;
const LOG_FILE = join(DATA_DIR, 'refresh.log');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
const HEADERS = {
  'Cache-Control': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  // Text on the page comes from outside sources, so only our own scripts and Chart.js may run.
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net/npm/chart.js@4.4.7/; style-src 'self' 'unsafe-inline'; " +
    "img-src 'self' data: https://assets.nhle.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------------- Static site ----------------
createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
  let path;
  try {
    path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([\\/])+/, '');
  } catch {
    return res.writeHead(400).end();
  }
  if (path === 'healthz') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
  const file = path === 'data.js' ? join(DATA_DIR, 'data.js') : join(SITE, path || 'index.html');
  if (path !== 'data.js' && file !== SITE && !file.startsWith(SITE + sep)) return res.writeHead(403).end();
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, HEADERS).end('Not found');
  }
}).listen(PORT, '0.0.0.0', () => log(`Stats page on port ${PORT}`));

// ---------------- Scheduler ----------------
let running = false;

// The most recent scheduled time at or before now, in local time (TZ).
function lastScheduled(hour, now = new Date()) {
  const s = new Date(now);
  s.setHours(hour, 0, 0, 0);
  if (s > now) s.setDate(s.getDate() - 1);
  return s;
}
function nextScheduled(hour, now = new Date()) {
  const s = lastScheduled(hour, now);
  s.setDate(s.getDate() + 1);
  return s;
}

function writeStatus(patch) {
  const cur = readJson(STATUS_FILE, {});
  writeJsonAtomic(STATUS_FILE, { ...cur, ...patch });
}

async function runBuild(reason) {
  const cfg = readConfig();
  if (!cfg.team || running) return;
  running = true;
  const startedAt = new Date().toISOString();
  writeStatus({ state: 'running', team: cfg.team, reason, startedAt, message: null });
  log(`Refresh (${reason}) for ${cfg.team}`);
  const child = spawn(process.execPath, [join(ROOT, 'build.mjs')], { env: process.env, cwd: ROOT });
  // A stuck refresh would block every later one, so end it after 10 minutes.
  const timer = setTimeout(() => child.kill('SIGKILL'), 10 * 60 * 1000);
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const code = await new Promise((resolve) => child.on('close', resolve));
  clearTimeout(timer);
  running = false;
  await appendFile(LOG_FILE, output).catch(() => {});
  await trimLog();
  const lastLine = output.trim().split('\n').at(-1) ?? '';
  const finishedAt = new Date().toISOString();
  if (code === 0) {
    writeStatus({ state: 'ok', team: cfg.team, finishedAt, lastSuccessAt: startedAt, lastSuccessTeam: cfg.team, lastAttemptAt: startedAt, message: lastLine.replace(/^\S+\s/, '') });
  } else {
    writeStatus({ state: 'error', team: cfg.team, finishedAt, lastAttemptAt: startedAt, message: lastLine.replace(/^\S+\s/, '') });
  }
  log(`Refresh ${code === 0 ? 'done' : 'failed'}: ${lastLine}`);
}

async function trimLog() {
  try {
    const s = await stat(LOG_FILE);
    if (s.size > 512 * 1024) {
      const text = await readFile(LOG_FILE, 'utf8');
      await writeFile(LOG_FILE, text.slice(-256 * 1024));
    }
  } catch {}
}

async function tick() {
  if (running) return;
  const cfg = readConfig();
  const status = readJson(STATUS_FILE, {});
  const now = new Date();
  const nextRunAt = nextScheduled(cfg.updateHour, now).toISOString();
  if (status.nextRunAt !== nextRunAt) writeStatus({ nextRunAt, updateHour: cfg.updateHour });
  if (!cfg.team) return;

  if (existsSync(REFRESH_FLAG)) {
    await unlink(REFRESH_FLAG).catch(() => {});
    return runBuild('requested on the configuration page');
  }
  if (status.lastSuccessTeam !== cfg.team || !existsSync(join(DATA_DIR, 'data.js'))) {
    // New team (or no data yet). Don't hammer the APIs if it keeps failing: retry every 15 minutes.
    const lastTry = Date.parse(status.lastAttemptAt ?? 0) || 0;
    const sameTeamFailed = status.state === 'error' && status.team === cfg.team;
    if (!sameTeamFailed || now - lastTry > 15 * 60 * 1000) return runBuild('team changed');
    return;
  }
  const due = lastScheduled(cfg.updateHour, now);
  const lastOk = Date.parse(status.lastSuccessAt ?? 0) || 0;
  const lastTry = Date.parse(status.lastAttemptAt ?? 0) || 0;
  if (lastOk < due.getTime() && (lastTry < due.getTime() || now - lastTry > 30 * 60 * 1000)) {
    return runBuild(`daily refresh (${hourLabel(cfg.updateHour)})`);
  }
}

// A crash mid-refresh would leave "running" in the status file.
if (readJson(STATUS_FILE, {}).state === 'running') writeStatus({ state: 'error', message: 'Interrupted by a restart' });
log(`Data folder ${DATA_DIR}; settings ${existsSync(CONFIG_FILE) ? 'found' : 'not set yet — open the configuration page'}`);
setInterval(() => tick().catch((e) => log('Scheduler error:', e.message)), 15 * 1000);
tick().catch((e) => log('Scheduler error:', e.message));
