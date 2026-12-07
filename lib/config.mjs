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

export const MAX_MILESTONES = 5;

// Allowed record/milestone stat types per role (source of truth shared with build.mjs and the config UI).
export const MILESTONE_STATS = Object.freeze({
  coach: [
    { key: 'careerWins', label: 'Career Coaching Wins', unit: 'wins', scope: 'career', field: 'wins' },
    { key: 'careerGames', label: 'Career Games Coached', unit: 'games', scope: 'career', field: 'games' },
    { key: 'franchiseWins', label: 'Franchise Coaching Wins', unit: 'wins', scope: 'franchise', field: 'wins' },
    { key: 'franchiseGames', label: 'Franchise Games Coached', unit: 'games', scope: 'franchise', field: 'games' },
    { key: 'playoffWins', label: 'Career Playoff Coaching Wins', unit: 'playoff wins', scope: 'playoffs', field: 'wins' },
    { key: 'playoffGames', label: 'Career Playoff Games Coached', unit: 'playoff games', scope: 'playoffs', field: 'games' },
  ],
  skater: [
    { key: 'careerGoals', label: 'Career Goals', unit: 'goals', scope: 'career', field: 'goals' },
    { key: 'careerAssists', label: 'Career Assists', unit: 'assists', scope: 'career', field: 'assists' },
    { key: 'careerPoints', label: 'Career Points', unit: 'points', scope: 'career', field: 'points' },
    { key: 'careerGames', label: 'Career Games Played', unit: 'games', scope: 'career', field: 'gamesPlayed' },
    { key: 'careerPpGoals', label: 'Career Power-Play Goals', unit: 'PP goals', scope: 'career', field: 'powerPlayGoals' },
    { key: 'careerGwg', label: 'Career Game-Winning Goals', unit: 'GWG', scope: 'career', field: 'gameWinningGoals' },
    { key: 'seasonGoals', label: 'Season Goals', unit: 'goals', scope: 'season', field: 'goals' },
    { key: 'seasonAssists', label: 'Season Assists', unit: 'assists', scope: 'season', field: 'assists' },
    { key: 'seasonPoints', label: 'Season Points', unit: 'points', scope: 'season', field: 'points' },
    { key: 'playoffGoals', label: 'Career Playoff Goals', unit: 'playoff goals', scope: 'playoffs', field: 'goals' },
    { key: 'playoffPoints', label: 'Career Playoff Points', unit: 'playoff points', scope: 'playoffs', field: 'points' },
  ],
  goalie: [
    { key: 'careerWins', label: 'Career Wins', unit: 'wins', scope: 'career', field: 'wins' },
    { key: 'careerShutouts', label: 'Career Shutouts', unit: 'shutouts', scope: 'career', field: 'shutouts' },
    { key: 'careerGames', label: 'Career Games Played', unit: 'games', scope: 'career', field: 'gamesPlayed' },
    { key: 'seasonWins', label: 'Season Wins', unit: 'wins', scope: 'season', field: 'wins' },
    { key: 'seasonShutouts', label: 'Season Shutouts', unit: 'shutouts', scope: 'season', field: 'shutouts' },
    { key: 'playoffWins', label: 'Career Playoff Wins', unit: 'playoff wins', scope: 'playoffs', field: 'wins' },
    { key: 'playoffShutouts', label: 'Career Playoff Shutouts', unit: 'playoff shutouts', scope: 'playoffs', field: 'shutouts' },
  ],
});

export const milestoneStatDef = (role, key) => MILESTONE_STATS[role]?.find((s) => s.key === key) ?? null;

export const DEFAULTS = Object.freeze({ team: null, updateHour: 7, milestones: Object.freeze([]) });

export function validate(input) {
  const errors = [];
  const out = { team: DEFAULTS.team, updateHour: DEFAULTS.updateHour, milestones: [] };
  if (input == null || typeof input !== 'object' || Array.isArray(input)) return { errors: ['Settings must be an object.'] };
  if (input.team != null) {
    if (typeof input.team !== 'string' || !teamByAbbrev(input.team)) errors.push('Pick one of the 32 NHL teams.');
    else out.team = input.team;
  }
  if (input.updateHour != null) {
    if (!Number.isInteger(input.updateHour) || input.updateHour < 0 || input.updateHour > 23) errors.push('Page Update time must be an hour from 0 to 23.');
    else out.updateHour = input.updateHour;
  }
  if (input.milestones != null) {
    if (!Array.isArray(input.milestones)) {
      errors.push('Tracked records must be a list.');
    } else if (input.milestones.length > MAX_MILESTONES) {
      errors.push(`You can track at most ${MAX_MILESTONES} records at once.`);
    } else {
      input.milestones.forEach((m, i) => {
        const prefix = `Record #${i + 1}:`;
        if (m == null || typeof m !== 'object' || Array.isArray(m)) {
          errors.push(`${prefix} invalid entry.`);
          return;
        }
        if (typeof m.role !== 'string' || !MILESTONE_STATS[m.role]) {
          errors.push(`${prefix} choose a player or coach.`);
          return;
        }
        const statDef = typeof m.stat === 'string' ? milestoneStatDef(m.role, m.stat) : null;
        if (!statDef) errors.push(`${prefix} pick a valid record type.`);

        let id;
        if (m.role === 'coach') {
          id = typeof m.id === 'string' ? m.id.trim() : '';
          if (!id || id.length > 80) errors.push(`${prefix} choose a coach.`);
        } else {
          id = typeof m.id === 'number' ? m.id : Number(m.id);
          if (!Number.isInteger(id) || id < 1 || id > 99999999) errors.push(`${prefix} choose a player.`);
        }

        const name = typeof m.name === 'string' ? m.name.trim() : m.role === 'coach' && typeof id === 'string' ? id : '';
        if (!name || name.length > 80) errors.push(`${prefix} missing person name.`);

        const target = typeof m.target === 'number' ? m.target : Number(m.target);
        if (!Number.isInteger(target) || target < 1 || target > 10000) errors.push(`${prefix} target must be a whole number from 1 to 10,000.`);

        const label = m.label == null ? '' : typeof m.label === 'string' ? m.label.trim() : null;
        if (label === null || label.length > 80) errors.push(`${prefix} custom label must be 80 characters or fewer.`);

        if (statDef && name && label !== null && Number.isInteger(target) && target >= 1 && target <= 10000 && id) {
          out.milestones.push({ role: m.role, id, name, stat: statDef.key, target, label });
        }
      });
    }
  }
  return errors.length ? { errors } : { config: out };
}

export function readConfig() {
  try {
    if (!existsSync(CONFIG_FILE)) return { team: DEFAULTS.team, updateHour: DEFAULTS.updateHour, milestones: [] };
    const { config } = validate(JSON.parse(readFileSync(CONFIG_FILE, 'utf8')));
    return config ?? { team: DEFAULTS.team, updateHour: DEFAULTS.updateHour, milestones: [] };
  } catch {
    return { team: DEFAULTS.team, updateHour: DEFAULTS.updateHour, milestones: [] };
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
