// Settings shared by the tracker and the configuration page.
// config.json is the single place personal choices are stored; validate() is the source of truth for allowed values.
import { readFileSync, existsSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.DATA_DIR || join(ROOT, 'data');
export const CONFIG_FILE = join(DATA_DIR, 'config.json');
export const STATUS_FILE = join(DATA_DIR, 'status.json');
export const REFRESH_FLAG = join(DATA_DIR, 'refresh-request');

export const TEAMS = JSON.parse(readFileSync(join(ROOT, 'lib', 'teams.json'), 'utf8'));
export const teamByAbbrev = (abbrev) => TEAMS.find((t) => t.abbrev === abbrev) ?? null;

export const DEFAULTS = Object.freeze({ team: null, updateHour: 7 });

export function validate(input) {
  const errors = [];
  const out = { ...DEFAULTS };
  if (input == null || typeof input !== 'object' || Array.isArray(input)) return { errors: ['Settings must be an object.'] };
  if (input.team != null) {
    if (typeof input.team !== 'string' || !teamByAbbrev(input.team)) errors.push('Pick one of the 32 NHL teams.');
    else out.team = input.team;
  }
  if (input.updateHour != null) {
    if (!Number.isInteger(input.updateHour) || input.updateHour < 0 || input.updateHour > 23) errors.push('Page Update time must be an hour from 0 to 23.');
    else out.updateHour = input.updateHour;
  }
  return errors.length ? { errors } : { config: out };
}

export function readConfig() {
  try {
    if (!existsSync(CONFIG_FILE)) return { ...DEFAULTS };
    const { config } = validate(JSON.parse(readFileSync(CONFIG_FILE, 'utf8')));
    return config ?? { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

// Write to a temp file then rename, so readers never see a half-written file.
export function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
