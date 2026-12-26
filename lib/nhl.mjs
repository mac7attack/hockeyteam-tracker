// Shared NHL/ESPN fetch helper and player/coach milestone lookups.
// Used by both build.mjs (data refresh) and admin.mjs (config page roster/coach picker).
import { MILESTONE_STATS, milestoneStatDef } from './config.mjs';

export const NHL = 'https://api-web.nhle.com/v1';
export const NHL_STATS = 'https://api.nhle.com/stats/rest/en';
export const NHL_RECORDS = 'https://records.nhl.com/site/api';
export const FORGE = 'https://forge-dapi.d3.nhle.com/v2/content/en-us';
export const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl';

const USER_AGENT = 'hockeyteam-tracker/1.0 (self-hosted dashboard)';

export async function get(url, type = 'json', tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
      return type === 'json' ? await res.json() : await res.text();
    } catch (err) {
      if (i >= tries) throw new Error(`GET ${url} failed: ${err.message}`);
      await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
}

const normName = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const formatShortDate = (ymd) => {
  if (!ymd) return null;
  const [y, m, d] = ymd.split('-').map(Number);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1];
  return mon ? `${mon} ${d}` : null;
};

// Fetch active NHL head coach records for a team (career regular season, career playoffs, and franchise totals).
export async function fetchCoachData(teamAbbrev) {
  const q = (expr, limit = 100) => `cayenneExp=${encodeURIComponent(expr)}&limit=${limit}`;
  const [careerRegRes, careerPoRes, franRes] = await Promise.all([
    get(`${NHL_RECORDS}/coach-career-records?${q('gameTypeId=2 and activeCoach=true', 100)}`),
    get(`${NHL_RECORDS}/coach-career-records?${q('gameTypeId=3 and activeCoach=true', 100)}`),
    get(`${NHL_RECORDS}/coach-franchise-records?${q(`teamAbbrev="${teamAbbrev}" and activeCoach=true`, 50)}`),
  ]);

  const careerReg = new Map();
  const careerPo = new Map();
  const franchiseReg = new Map();
  const franchisePo = new Map();

  for (const r of careerRegRes.data ?? []) careerReg.set(normName(r.coachName), r);
  for (const r of careerPoRes.data ?? []) careerPo.set(normName(r.coachName), r);

  // A coach can appear once per gameTypeId for a franchise; pick the most recent regular-season coach for the team.
  let currentCoach = null;
  for (const r of franRes.data ?? []) {
    const key = normName(r.coachName);
    if (r.gameTypeId === 2) {
      const prev = franchiseReg.get(key);
      if (!prev || (r.lastCoachedDate ?? '') > (prev.lastCoachedDate ?? '')) franchiseReg.set(key, r);
      if (!currentCoach || (r.lastCoachedDate ?? '') > (currentCoach.lastCoachedDate ?? '')) currentCoach = r;
    } else if (r.gameTypeId === 3) {
      const prev = franchisePo.get(key);
      if (!prev || (r.lastCoachedDate ?? '') > (prev.lastCoachedDate ?? '')) franchisePo.set(key, r);
    }
  }

  return { currentCoach, careerReg, careerPo, franchiseReg, franchisePo };
}

export function extractCoachStats(coachData, coachName) {
  const key = normName(coachName);
  const cReg = coachData.careerReg.get(key) ?? null;
  const cPo = coachData.careerPo.get(key) ?? null;
  const fReg = coachData.franchiseReg.get(key) ?? null;
  return {
    found: Boolean(cReg || fReg || cPo),
    name: cReg?.coachName ?? fReg?.coachName ?? coachName,
    stats: {
      careerWins: cReg?.wins ?? 0,
      careerGames: cReg?.games ?? 0,
      franchiseWins: fReg?.wins ?? 0,
      franchiseGames: fReg?.games ?? 0,
      playoffWins: cPo?.wins ?? 0,
      playoffGames: cPo?.games ?? 0,
    },
    careerGP: cReg?.games ?? 0,
    careerWins: cReg?.wins ?? 0,
    playoffGP: cPo?.games ?? 0,
    playoffWins: cPo?.wins ?? 0,
    winPctg: cReg?.winPctg ?? (cReg?.games ? cReg.wins / cReg.games : 0),
  };
}

export function extractPlayerStats(landing, role) {
  const reg = landing.careerTotals?.regularSeason ?? {};
  const po = landing.careerTotals?.playoffs ?? {};
  const sub = landing.featuredStats?.regularSeason?.subSeason ?? {};
  const stats = {};
  for (const def of MILESTONE_STATS[role] ?? []) {
    const src = def.scope === 'career' ? reg : def.scope === 'season' ? sub : po;
    stats[def.key] = Number(src?.[def.field] ?? 0);
  }
  const fullName = `${landing.firstName?.default ?? ''} ${landing.lastName?.default ?? ''}`.trim();
  return {
    name: fullName,
    headshot: landing.headshot ?? null,
    number: landing.sweaterNumber ?? null,
    position: landing.position ?? (role === 'goalie' ? 'G' : ''),
    stats,
    seasonGP: Number(sub.gamesPlayed ?? 0),
    careerGP: Number(reg.gamesPlayed ?? 0),
    playoffGP: Number(po.gamesPlayed ?? 0),
    subSeason: sub,
    careerReg: reg,
    careerPo: po,
  };
}

// Fetch the team's active roster and current head coach for the config page picker.
export async function fetchTeamPeople(teamAbbrev) {
  const [roster, coachData] = await Promise.all([
    get(`${NHL}/roster/${teamAbbrev}/current`),
    fetchCoachData(teamAbbrev).catch(() => null),
  ]);

  const mapPlayer = (p, role, group) => ({
    role,
    group,
    id: p.id,
    name: `${p.firstName?.default ?? ''} ${p.lastName?.default ?? ''}`.trim(),
    lastName: p.lastName?.default ?? '',
    number: p.sweaterNumber ?? null,
    position: p.positionCode ?? (role === 'goalie' ? 'G' : ''),
    headshot: p.headshot ?? null,
  });

  const byLast = (a, b) => a.lastName.localeCompare(b.lastName) || a.name.localeCompare(b.name);
  const skaters = [
    ...(roster.forwards ?? []).map((p) => mapPlayer(p, 'skater', 'Forwards')),
    ...(roster.defensemen ?? []).map((p) => mapPlayer(p, 'skater', 'Defense')),
  ].sort(byLast);
  const goalies = (roster.goalies ?? []).map((p) => mapPlayer(p, 'goalie', 'Goalies')).sort(byLast);

  const coaches = [];
  if (coachData?.currentCoach) {
    const c = extractCoachStats(coachData, coachData.currentCoach.coachName);
    coaches.push({
      role: 'coach',
      group: 'Head Coach',
      id: c.name,
      name: c.name,
      position: 'HC',
      headshot: null,
      stats: c.stats,
    });
  }

  return { coaches, skaters, goalies };
}

function estimatePace({ role, def, current, target, snap, standings, remainingRegGames }) {
  const remaining = Math.max(0, target - current);
  if (remaining === 0) {
    const over = current - target;
    return {
      games: 0,
      etaText: over > 0 ? `Target passed (+${over})` : 'Milestone reached',
      rateText: null,
    };
  }

  const teamGP = standings?.gamesPlayed ?? 0;
  const teamWins = standings?.wins ?? 0;
  const remSchedule = remainingRegGames ?? [];

  // Playoff milestones cannot map onto the regular-season schedule; use career playoff pace.
  if (def.scope === 'playoffs') {
    const poGP = snap.playoffGP ?? 0;
    const rate = def.field === 'games' || def.field === 'gamesPlayed' ? 1 : poGP > 0 ? current / poGP : 0;
    if (rate <= 0) return { games: null, etaText: 'Pace starts with playoff action', rateText: null };
    const games = Math.ceil(remaining / rate);
    const rateLabel = def.field === 'games' || def.field === 'gamesPlayed' ? '1 per playoff game' : `${rate.toFixed(2)} ${def.unit}/playoff GP`;
    return { games, etaText: `~${games} playoff ${games === 1 ? 'game' : 'games'}`, rateText: `at ${rateLabel}` };
  }

  // Regular-season coach milestones: games are 1:1 with team games; wins use season team win rate (or career win% early).
  if (role === 'coach') {
    const isGames = def.field === 'games';
    let rate = 1;
    let rateText = '1 per team game';
    if (!isGames) {
      if (teamGP >= 5 && teamWins > 0) {
        rate = teamWins / teamGP;
        rateText = `at ${Math.round(rate * 100)}% season win pace`;
      } else if (snap.winPctg > 0) {
        rate = snap.winPctg;
        rateText = `at ${Math.round(rate * 100)}% career win pace`;
      } else {
        return { games: null, etaText: 'Pace available once wins are recorded', rateText: null };
      }
    }
    const games = Math.ceil(remaining / rate);
    if (games <= remSchedule.length) {
      const approx = formatShortDate(remSchedule[games - 1]?.gameDate);
      return { games, etaText: approx ? `~${games} team games (est. ${approx})` : `~${games} team games`, rateText };
    }
    const seasons = (games / 82).toFixed(1);
    return { games, etaText: `~${games} team games (~${seasons} seasons)`, rateText };
  }

  // Skater and goalie regular-season milestones (career or single-season).
  const isGames = def.field === 'gamesPlayed';
  const seasonGP = snap.seasonGP ?? 0;
  const careerGP = snap.careerGP ?? 0;
  const seasonVal = Number(snap.subSeason?.[def.field] ?? 0);
  const careerVal = Number(snap.careerReg?.[def.field] ?? 0);

  let rate = 0;
  let basis = '';
  if (isGames) {
    rate = 1;
    basis = 'per game played';
  } else if (def.scope === 'season') {
    if (seasonGP > 0 && seasonVal > 0) {
      rate = seasonVal / seasonGP;
      basis = `${rate.toFixed(2)}/GP this season`;
    } else if (careerGP > 0 && careerVal > 0) {
      rate = careerVal / careerGP;
      basis = `${rate.toFixed(2)}/GP career pace`;
    }
  } else {
    if (seasonGP >= 5 && seasonVal > 0) {
      rate = seasonVal / seasonGP;
      basis = `${rate.toFixed(2)}/GP this season`;
    } else if (careerGP > 0 && careerVal > 0) {
      rate = careerVal / careerGP;
      basis = `${rate.toFixed(2)}/GP career pace`;
    }
  }

  if (rate <= 0) return { games: null, etaText: `Pace starts after first ${def.unit.replace(/s$/, '')}`, rateText: null };

  const games = Math.ceil(remaining / rate);
  const gameUnit = role === 'goalie' ? (games === 1 ? 'appearance' : 'appearances') : games === 1 ? 'game' : 'games';

  if (def.scope === 'season') {
    const seasonGamesLeft = remSchedule.length;
    const goalieShare = role === 'goalie' && teamGP > 0 ? Math.min(1, seasonGP / teamGP) : 1;
    const estRemainingPlayerGames = Math.max(0, Math.round(seasonGamesLeft * goalieShare));
    const proj = Math.round(current + rate * estRemainingPlayerGames);
    if (games <= estRemainingPlayerGames && role !== 'goalie') {
      const approx = formatShortDate(remSchedule[games - 1]?.gameDate);
      return { games, etaText: approx ? `~${games} ${gameUnit} (est. ${approx})` : `~${games} ${gameUnit}`, rateText: `on pace for ${proj} (${basis})` };
    }
    if (seasonGamesLeft > 0) {
      const needed = (remaining / Math.max(1, estRemainingPlayerGames)).toFixed(2);
      return { games, etaText: `On pace for ${proj} this season`, rateText: `needs ${needed}/GP over ~${estRemainingPlayerGames} left` };
    }
    return { games, etaText: `Finished at ${current} of ${target}`, rateText: basis };
  }

  if (role !== 'goalie' && games <= remSchedule.length) {
    const approx = formatShortDate(remSchedule[games - 1]?.gameDate);
    return { games, etaText: approx ? `~${games} ${gameUnit} (est. ${approx})` : `~${games} ${gameUnit}`, rateText: `at ${basis}` };
  }
  const seasons = (games / (role === 'goalie' ? 50 : 82)).toFixed(1);
  const extra = games > 40 ? ` (~${seasons} seasons)` : '';
  return { games, etaText: `~${games} ${gameUnit}${extra}`, rateText: `at ${basis}` };
}

// Resolve all configured milestones for the team during a data refresh.
export async function resolveMilestones(milestones, { teamAbbrev, teamLogo, standings, schedule }) {
  if (!milestones?.length) return [];

  const isFinal = (g) => g.gameState === 'OFF' || g.gameState === 'FINAL';
  const remainingRegGames = (schedule?.games ?? []).filter((g) => g.gameType === 2 && !isFinal(g));

  const needCoach = milestones.some((m) => m.role === 'coach');
  const playerIds = [...new Set(milestones.filter((m) => m.role !== 'coach').map((m) => m.id))];

  const [coachData, ...playerLandings] = await Promise.all([
    needCoach ? fetchCoachData(teamAbbrev) : null,
    ...playerIds.map((id) => get(`${NHL}/player/${id}/landing`)),
  ]);
  const landings = new Map(playerIds.map((id, i) => [id, playerLandings[i]]));

  return milestones
    .map((m) => {
      const def = milestoneStatDef(m.role, m.stat);
      if (!def) return null;
      const snap =
        m.role === 'coach'
          ? extractCoachStats(coachData, m.id)
          : extractPlayerStats(landings.get(m.id), m.role);
      const current = Number(snap.stats?.[def.key] ?? 0);
      const remaining = Math.max(0, m.target - current);
      const pct = Math.min(100, Math.round((current / m.target) * 1000) / 10);
      const pace = estimatePace({ role: m.role, def, current, target: m.target, snap, standings, remainingRegGames });
      return {
        role: m.role,
        id: m.id,
        name: snap.name || m.name,
        position: m.role === 'coach' ? 'Head Coach' : snap.position,
        number: snap.number ?? null,
        headshot: m.role === 'coach' ? teamLogo : snap.headshot ?? teamLogo,
        isCoach: m.role === 'coach',
        stat: def.key,
        statLabel: def.label,
        unit: def.unit,
        title: m.label || `${m.target.toLocaleString('en-US')} ${def.label}`,
        current,
        target: m.target,
        remaining,
        reached: current >= m.target,
        pct,
        pace,
      };
    })
    .filter(Boolean);
}
