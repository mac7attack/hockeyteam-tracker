// NHL team tracker: data refresh.
// Fetches the NHL API, the NHL.com game recap, ESPN injury/transaction reports and the team's YouTube feed
// for the team chosen on the configuration page, then writes data/data.js for the stats page.
// Run: node build.mjs   (the tracker container runs it daily at the configured hour)

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, readConfig, teamByAbbrev, writeJsonAtomic } from './lib/config.mjs';
import { NHL, NHL_STATS, FORGE, ESPN, get, resolveMilestones } from './lib/nhl.mjs';

const CACHE = join(DATA_DIR, 'cache');
const BOX_CACHE = join(CACHE, 'boxscores');
const NHL_YT_CHANNEL = 'UCqFMzb-4AUf6WAIbl132QKA'; // the league's channel, used when the team hasn't posted highlights
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const config = readConfig();
const T = teamByAbbrev(config.team);
const TEAM = T?.abbrev;
let SEASON = '';

const log = (...a) => console.log(new Date().toISOString(), ...a);

const isFinal = (g) => g.gameState === 'OFF' || g.gameState === 'FINAL';
const isSeasonGame = (g) => String(g.season) === SEASON && (g.gameType === 2 || g.gameType === 3);
const teamName = (t) => `${t.placeName?.default ?? ''} ${t.commonName?.default ?? ''}`.trim();

async function boxscore(id) {
  const file = join(BOX_CACHE, `${id}.json`);
  if (existsSync(file)) return JSON.parse(await readFile(file, 'utf8'));
  const box = await get(`${NHL}/gamecenter/${id}/boxscore`);
  if (isFinal(box)) await writeFile(file, JSON.stringify(box));
  return box;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

// Per-game result from the tracked team's point of view.
function gameResult(box) {
  const home = box.homeTeam.abbrev === TEAM;
  const us = home ? box.homeTeam : box.awayTeam;
  const them = home ? box.awayTeam : box.homeTeam;
  const period = box.gameOutcome?.lastPeriodType ?? 'REG';
  const won = us.score > them.score;
  const decision = won ? 'W' : period === 'REG' ? 'L' : 'OTL';
  return {
    id: box.id,
    date: box.gameDate,
    startTimeUTC: box.startTimeUTC,
    gameType: box.gameType,
    home,
    opp: them.abbrev,
    oppName: teamName(them),
    oppCommon: them.commonName?.default ?? '',
    oppPlace: them.placeName?.default ?? '',
    gf: us.score,
    ga: them.score,
    sog: us.sog,
    oppSog: them.sog,
    period,
    decision,
    points: decision === 'W' ? 2 : decision === 'OTL' ? 1 : 0,
  };
}

function ourPlayers(box) {
  const side = box.homeTeam.abbrev === TEAM ? 'homeTeam' : 'awayTeam';
  const s = box.playerByGameStats?.[side] ?? {};
  return { skaters: [...(s.forwards ?? []), ...(s.defense ?? [])], goalies: s.goalies ?? [] };
}

// Players whose point streak is alive through the last game (missed games don't break a streak).
function pointStreaks(boxes) {
  const streak = new Map();
  for (const box of boxes) {
    for (const p of ourPlayers(box).skaters) {
      const prev = streak.get(p.playerId) ?? { name: p.name.default, games: 0, goals: 0, assists: 0 };
      if (p.points > 0) {
        streak.set(p.playerId, { name: p.name.default, games: prev.games + 1, goals: prev.goals + p.goals, assists: prev.assists + p.assists });
      } else {
        streak.set(p.playerId, { name: p.name.default, games: 0, goals: 0, assists: 0 });
      }
    }
  }
  const scoredLast = new Set(ourPlayers(boxes.at(-1)).skaters.filter((p) => p.points > 0).map((p) => p.playerId));
  return [...streak.entries()]
    .filter(([id, s]) => scoredLast.has(id) && s.games >= 3)
    .map(([, s]) => s)
    .sort((a, b) => b.games - a.games);
}

function teamStreaks(results) {
  let win = 0;
  let point = 0;
  for (let i = results.length - 1; i >= 0 && results[i].decision === 'W'; i--) win++;
  for (let i = results.length - 1; i >= 0 && results[i].decision !== 'L'; i--) point++;
  const rec = { W: 0, L: 0, OTL: 0 };
  results.slice(results.length - point).forEach((r) => rec[r.decision]++);
  return { win, point, pointRecord: `${rec.W}-${rec.L}-${rec.OTL}` };
}

const stripForge = (s) =>
  s.replace(/<forge-entity[^>]*>(.*?)<\/forge-entity>/g, '$1').replace(/\*\*/g, '').replace(/<[^>]+>/g, '').trim();

// Pull milestone sentences about the team's players out of the NHL.com game recap.
async function recapNotes(gameId, ourNames) {
  const list = await get(`${FORGE}/stories?tags.slug=gameid-${gameId}&$limit=10`);
  const story = (list.items ?? []).find((s) => (s.tags ?? []).some((t) => t.slug === 'game-recap'));
  if (!story) return { url: null, headline: null, notes: [] };
  const full = await get(story.selfUrl);
  const text = (full.parts ?? []).filter((p) => p.type === 'markdown').map((p) => p.content).join('\n');
  const sentences = text
    .split('\n')
    .filter((line) => !line.trim().startsWith('"') && !line.includes(' said.'))
    .flatMap((line) => stripForge(line).split(/(?<=[.!?])\s+(?=[A-Z])/));
  const milestone =
    /\b\d{1,4}(st|nd|rd|th)\b[^.]*\b(NHL|career|goal|point|assist|win|game|shutout)|\bfirst (NHL|career)\b|\bhat trick\b|\bfranchise record\b|\bmilestone\b/i;
  const notes = sentences
    .filter((s) => milestone.test(s) && ourNames.some((n) => s.includes(n)))
    .filter((s) => s.length < 220)
    .slice(0, 5);
  return { url: `https://www.nhl.com/news/${story.slug}`, headline: full.headline ?? story.title, notes };
}

// ---- Game Highlights link ----
// Teams title their highlight videos differently ("Game Highlights | 11.30.2026", "HIGHLIGHTS: Blues vs. Penguins - Dec. 2, 2026",
// "Toyota Game Recap 12/1/2026"...), so a video counts when it was published within 3 days after puck drop, its title says
// "highlights" or "game recap", and the title names the opponent or the game date in any common format.
function dateMentions(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const yy = String(y).slice(2);
  const mon = MONTHS[m - 1];
  const mm = String(m).padStart(2, '0');
  const dd = String(d).padStart(2, '0');
  const numeric = new RegExp(`(^|[^\\d])(${m}|${mm})[./-](${d}|${dd})([./-](${y}|${yy}))?(?!\\d)`);
  const words = new RegExp(`\\b(${mon}|${mon.slice(0, 3)}\\.?)\\s+${d}(?!\\d)`, 'i');
  return (title) => numeric.test(title) || words.test(title);
}

function parseFeed(xml) {
  return xml
    .split('<entry>')
    .slice(1)
    .map((e) => ({
      id: e.match(/<yt:videoId>([^<]*)<\/yt:videoId>/)?.[1],
      title: (e.match(/<title>([^<]*)<\/title>/)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'"),
      published: Date.parse(e.match(/<published>([^<]*)<\/published>/)?.[1] ?? ''),
    }))
    .filter((v) => v.id);
}

async function highlightsLink(game) {
  const start = Date.parse(game.startTimeUTC);
  const inWindow = (v) => v.published >= start && v.published <= start + 3 * 24 * 3600 * 1000;
  const onDate = dateMentions(game.date);
  const names = (...list) => list.filter(Boolean).map((n) => n.toLowerCase());
  const mentions = (title, list) => list.some((n) => title.toLowerCase().includes(n));
  const opp = names(game.oppCommon, game.oppPlace, game.oppName);

  const sources = [
    // The team's own channel: highlights or game recap that names the opponent or the date.
    {
      channel: T.youtube.channelId,
      ok: (v) => /highlight|game recap/i.test(v.title) && !/#shorts/i.test(v.title) && (mentions(v.title, opp) || onDate(v.title)),
    },
    // The NHL's channel posts every game ("Jets vs. Mammoth | NHL Highlights | Dec 2, 2026"); its feed only reaches back about a day.
    { channel: NHL_YT_CHANNEL, ok: (v) => /NHL Highlights/i.test(v.title) && mentions(v.title, names(T.common)) && mentions(v.title, names(game.oppCommon)) },
  ];
  for (const src of sources) {
    try {
      const videos = parseFeed(await get(`https://www.youtube.com/feeds/videos.xml?channel_id=${src.channel}`, 'text')).filter(inWindow).filter(src.ok);
      videos.sort((a, b) => /highlight/i.test(b.title) - /highlight/i.test(a.title) || a.published - b.published);
      if (videos.length) return { url: `https://www.youtube.com/watch?v=${videos[0].id}`, title: videos[0].title, posted: true };
    } catch (err) {
      log('YouTube feed failed:', err.message);
    }
  }
  // Not found yet: a YouTube search for this game, which normally lists its highlights first once posted.
  const [y, m, d] = game.date.split('-').map(Number);
  const q = `${T.name} vs ${game.oppName} highlights ${MONTHS[m - 1]} ${d}, ${y}`;
  return { url: `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`, title: null, posted: false };
}

async function buildLastGame(results, boxes) {
  const last = results.at(-1);
  const box = boxes.at(-1);
  const achievements = [];
  const { skaters, goalies } = ourPlayers(box);

  for (const p of skaters.filter((s) => s.goals >= 3)) {
    achievements.push({ type: 'hat-trick', text: `${p.name.default} recorded a ${p.goals === 3 ? 'hat trick' : `${p.goals}-goal game`}` });
  }
  if (last.ga === 0) {
    const played = goalies.filter((g) => g.toi && g.toi !== '00:00');
    const gnames = played.map((g) => g.name.default);
    const saves = played.reduce((n, g) => n + (g.saves ?? 0), 0);
    achievements.push({
      type: 'shutout',
      text: played.length > 1 ? `Combined shutout by ${gnames.join(' and ')} (${saves} saves)` : `${gnames[0]} posted a ${saves}-save shutout`,
    });
  }
  for (const s of pointStreaks(boxes)) {
    achievements.push({ type: 'point-streak', text: `${s.name} extended his point streak to ${s.games} games (${s.goals}G, ${s.assists}A)` });
  }
  const ts = teamStreaks(results);
  if (ts.win >= 2) achievements.push({ type: 'team-streak', text: `The ${T.common} have won ${ts.win} straight` });
  if (ts.point >= 3 && ts.point > ts.win) {
    achievements.push({ type: 'team-streak', text: `Team point streak: ${ts.point} games (${ts.pointRecord})` });
  }

  let recap = { url: null, headline: null, notes: [] };
  try {
    const lastNames = skaters.concat(goalies).map((p) => p.name.default.split('. ').pop());
    recap = await recapNotes(last.id, lastNames);
    for (const n of recap.notes) achievements.push({ type: 'milestone', text: n });
  } catch (err) {
    log('Recap fetch failed:', err.message);
  }

  let scoring = [];
  let threeStars = [];
  let shootout = null;
  try {
    ({ scoring, threeStars, shootout } = await gameSummary(last.id));
  } catch (err) {
    log('Scoring summary fetch failed:', err.message);
  }

  return { ...last, achievements, recap, scoring, threeStars, shootout, highlights: await highlightsLink(last) };
}

const periodLabel = (pd) =>
  pd.periodType === 'SO' ? 'SO' : pd.periodType === 'OT' ? (pd.number > 4 ? `${pd.number - 3}OT` : 'OT') : ['1st', '2nd', '3rd'][pd.number - 1] ?? `P${pd.number}`;

// Goal-by-goal scoring summary and three stars from the NHL API game landing.
async function gameSummary(gameId) {
  const l = await get(`${NHL}/gamecenter/${gameId}/landing`);
  const scoring = (l.summary?.scoring ?? [])
    .filter((p) => p.periodDescriptor.periodType !== 'SO')
    .map((p) => ({
      period: periodLabel(p.periodDescriptor),
      goals: p.goals.map((g) => {
        const tags = [];
        if (g.strength === 'pp') tags.push('PP');
        if (g.strength === 'sh') tags.push('SH');
        if (/empty/i.test(g.goalModifier ?? '')) tags.push('EN');
        if (/penalty-shot/i.test(g.goalModifier ?? '')) tags.push('PS');
        return {
          team: g.teamAbbrev?.default,
          time: g.timeInPeriod,
          scorer: `${g.firstName?.default ?? ''} ${g.lastName?.default ?? ''}`.trim(),
          scorerTotal: g.goalsToDate,
          assists: (g.assists ?? []).map((a) => ({ name: `${a.firstName?.default ?? ''} ${a.lastName?.default ?? ''}`.trim(), total: a.assistsToDate })),
          tags,
          score: `${g.awayScore}-${g.homeScore}`,
        };
      }),
    }));
  const threeStars = (l.summary?.threeStars ?? []).map((s) => ({
    star: s.star,
    team: s.teamAbbrev,
    name: s.name?.default,
    position: s.position,
    headshot: s.headshot,
    line:
      s.position === 'G'
        ? `${s.savePctg != null ? s.savePctg.toFixed(3).replace(/^0/, '') : '—'} SV%, ${s.goalsAgainstAverage != null ? s.goalsAgainstAverage.toFixed(2) : '—'} GAA`
        : `${s.goals ?? 0}G, ${s.assists ?? 0}A`,
  }));
  const soEvents = l.summary?.shootout?.events ?? [];
  const shootout = soEvents.length
    ? soEvents.map((a) => ({
        team: a.teamAbbrev?.default,
        shooter: `${a.firstName?.default ?? ''} ${a.lastName?.default ?? ''}`.trim(),
        result: a.result,
        winner: !!a.gameWinner,
      }))
    : null;
  return { scoring, threeStars, shootout };
}

// TV networks: national broadcasts plus the team's own regional ones.
function upcoming(schedule) {
  const now = Date.now();
  const end = now + 14 * 24 * 3600 * 1000;
  return schedule.games
    .filter((g) => !isFinal(g) && Date.parse(g.startTimeUTC) >= now - 4 * 3600 * 1000 && Date.parse(g.startTimeUTC) <= end)
    .map((g) => {
      const home = g.homeTeam.abbrev === TEAM;
      const opp = home ? g.awayTeam : g.homeTeam;
      const ours = home ? 'H' : 'A';
      const all = g.tvBroadcasts ?? [];
      // National networks only from the team's own country (e.g. no Canadian national feeds for a US team).
      const country = all.find((b) => b.market === ours)?.countryCode ?? T.country;
      const tv = [...new Set(all.filter((b) => b.market === ours || (b.market === 'N' && b.countryCode === country)).map((b) => b.network.trim()))];
      return {
        id: g.id,
        date: g.gameDate,
        startTimeUTC: g.startTimeUTC,
        tbd: g.gameScheduleState !== 'OK',
        home,
        opp: opp.abbrev,
        oppName: teamName(opp),
        oppLogo: opp.darkLogo ?? opp.logo,
        venue: g.venue?.default ?? '',
        gameType: g.gameType,
        tv,
      };
    });
}

function standingsFrom(raw) {
  const c = raw.standings.find((t) => t.teamAbbrev.default === TEAM);
  return {
    asOf: c.date,
    gamesPlayed: c.gamesPlayed,
    wins: c.wins,
    losses: c.losses,
    otLosses: c.otLosses,
    points: c.points,
    goalDiff: c.goalDifferential,
    divisionRank: c.divisionSequence,
    divisionName: c.divisionName,
    leagueRank: c.leagueSequence,
    streak: c.streakCode ? `${c.streakCode}${c.streakCount}` : '—',
    home: `${c.homeWins}-${c.homeLosses}-${c.homeOtLosses}`,
    road: `${c.roadWins}-${c.roadLosses}-${c.roadOtLosses}`,
    lastTen: `${c.l10Wins}-${c.l10Losses}-${c.l10OtLosses}`,
    pointsPace: c.gamesPlayed ? Math.round((c.points / c.gamesPlayed) * 82) : null,
  };
}

// League rank with ties sharing a rank (1, 2, 2, 4). lowerIsBetter for goals against.
function leagueRank(rows, ourId, value, lowerIsBetter = false) {
  const ours = value(rows.find((r) => r.id === ourId));
  return 1 + rows.filter((r) => (lowerIsBetter ? value(r) < ours : value(r) > ours)).length;
}

// Second stat row: GF/GA (standings, so they match the Goal Diff box) and special teams (NHL stats API).
// The two sources are separate, so a problem with the stats API doesn't hold back the goals.
async function teamStats(teamId, rawStandings, prev) {
  const { standings } = rawStandings ?? (await get(`${NHL}/standings/now`));
  const table = standings.map((t) => ({ id: t.teamAbbrev.default, gf: t.goalFor, ga: t.goalAgainst }));
  const ours = table.find((t) => t.id === TEAM);
  const goals = {
    goalsFor: { value: ours.gf, rank: leagueRank(table, TEAM, (r) => r.gf) },
    goalsAgainst: { value: ours.ga, rank: leagueRank(table, TEAM, (r) => r.ga, true) },
  };
  try {
    return { ...goals, special: { ...(await specialTeams(teamId)), asOf: new Date().toISOString() } };
  } catch (err) {
    log('[specialTeams] failed — keeping previous data:', err.message);
    const before = prev?.teamStats;
    // Data saved by older versions has these four next to the goals, with no date.
    const special = before?.special ?? (before?.ppGoals
      ? { ppGoals: before.ppGoals, shGoals: before.shGoals, ppPct: before.ppPct, pkPct: before.pkPct, asOf: null }
      : null);
    return { ...goals, special };
  }
}

async function specialTeams(teamId) {
  const STATS = `${NHL_STATS}/team`;
  const q = `cayenneExp=seasonId=${SEASON}%20and%20gameTypeId=2&limit=50`;
  const [summary, pp, pk] = await Promise.all([
    get(`${STATS}/summary?${q}`),
    get(`${STATS}/powerplay?${q}`),
    get(`${STATS}/penaltykill?${q}`),
  ]);
  const pick = (rows) => rows.find((r) => r.teamId === teamId);
  const byTeam = (rows) => rows.map((r) => ({ ...r, id: r.teamId }));
  const S = byTeam(summary.data);
  const P = byTeam(pp.data);
  const K = byTeam(pk.data);
  return {
    ppGoals: { value: pick(pp.data).powerPlayGoalsFor, rank: leagueRank(P, teamId, (r) => r.powerPlayGoalsFor) },
    shGoals: { value: pick(pk.data).shGoalsFor, rank: leagueRank(K, teamId, (r) => r.shGoalsFor) },
    ppPct: { value: pick(summary.data).powerPlayPct, rank: leagueRank(S, teamId, (r) => r.powerPlayPct) },
    pkPct: { value: pick(summary.data).penaltyKillPct, rank: leagueRank(S, teamId, (r) => r.penaltyKillPct) },
  };
}

async function injuries(lastBox) {
  const data = await get(`${ESPN}/injuries`);
  const team = (data.injuries ?? []).find((t) => t.id === T.espnId);
  const lineup = lastBox ? ourPlayers(lastBox) : { skaters: [], goalies: [] };
  const dressed = new Set([...lineup.skaters, ...lineup.goalies].map((p) => p.name.default.toLowerCase()));
  return (team?.injuries ?? [])
    .map((i) => {
      const a = i.athlete;
      const status = i.status ?? '';
      const dayToDay = /day-to-day/i.test(status);
      const playedLast = dressed.has(`${a.firstName?.[0]}. ${a.lastName}`.toLowerCase());
      const seasonOut = /season/i.test(i.longComment ?? '') && /out/i.test(status);
      // ESPN's details.returnDate is an estimate, not an official announcement, so it is never shown as a firm date.
      return {
        name: a.displayName,
        position: a.position?.abbreviation ?? '',
        injury: [i.details?.location, i.details?.type, i.details?.detail].filter(Boolean).join(' – ') || 'Undisclosed',
        status,
        expectedReturn: seasonOut ? 'Out for season' : dayToDay ? 'Day-to-day' : 'Not announced',
        updated: i.date,
        out: !playedLast && !/active/i.test(status),
      };
    })
    .filter((i) => i.out);
}

async function transactions() {
  const data = await get(`${ESPN}/transactions?team=${T.espnId}&limit=50`);
  return (data.transactions ?? [])
    .map((t) => ({ date: t.date, text: t.description }))
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, 20);
}

async function playoffBracket(endYear) {
  // The bracket only appears once the playoffs start (April onward).
  if (new Date() < new Date(`${endYear}-04-01T00:00:00`)) return null;
  try {
    const b = await get(`${NHL}/playoff-bracket/${endYear}`);
    if (!b.series?.length) return null;
    const team = (t, seed, wins) =>
      t ? { abbrev: t.abbrev, name: t.commonName?.default, seed, wins: wins ?? 0, logo: t.darkLogo ?? t.logo, id: t.id } : null;
    return b.series.map((s) => {
      const top = team(s.topSeedTeam, s.topSeedRankAbbrev, s.topSeedWins);
      const bottom = team(s.bottomSeedTeam, s.bottomSeedRankAbbrev, s.bottomSeedWins);
      return {
        round: s.playoffRound,
        title: s.seriesTitle,
        letter: s.seriesLetter,
        top,
        bottom,
        winnerAbbrev: [top, bottom].find((t) => t && t.id === s.winningTeamId)?.abbrev ?? null,
      };
    });
  } catch {
    return null;
  }
}

async function section(name, prev, fn) {
  try {
    return await fn();
  } catch (err) {
    log(`[${name}] failed — keeping previous data:`, err.message);
    return prev?.[name] ?? null;
  }
}

async function main() {
  if (!T) throw new Error('No team chosen yet. Pick one on the configuration page.');
  await mkdir(BOX_CACHE, { recursive: true });
  const latest = join(CACHE, `latest-${TEAM}.json`);
  const prev = existsSync(latest) ? JSON.parse(await readFile(latest, 'utf8')) : null;

  log(`Fetching ${T.name} schedule...`);
  const schedule = await get(`${NHL}/club-schedule-season/${TEAM}/now`);
  SEASON = String(schedule.currentSeason);
  const endYear = Number(SEASON.slice(4));
  const played = schedule.games.filter((g) => isSeasonGame(g) && isFinal(g));
  const anyGame = schedule.games[0];
  const teamId = anyGame ? (anyGame.homeTeam.abbrev === TEAM ? anyGame.homeTeam.id : anyGame.awayTeam.id) : null;
  log(`Fetching ${played.length} boxscores...`);
  const [boxes, rawStandings] = await Promise.all([
    mapLimit(played, 6, (g) => boxscore(g.id)),
    get(`${NHL}/standings/now`).catch((err) => {
      log('[standings] failed — keeping previous data:', err.message);
      return null;
    }),
  ]);
  const results = boxes.map(gameResult);

  const regular = results.filter((r) => r.gameType === 2);
  let pts = 0;
  let gf = 0;
  let ga = 0;
  let sog = 0;
  const graph = regular.map((r, i) => {
    pts += r.points;
    gf += r.gf;
    ga += r.ga;
    sog += r.sog;
    const gp = i + 1;
    return {
      gp,
      date: r.date,
      opp: r.opp,
      home: r.home,
      gf: r.gf,
      ga: r.ga,
      sog: r.sog,
      decision: r.decision,
      period: r.period,
      points: r.points,
      ppg: +(pts / gp).toFixed(3),
      gdpg: +((gf - ga) / gp).toFixed(3),
      spg: +(sog / gp).toFixed(2),
      gpg: +(gf / gp).toFixed(3),
      totals: { points: pts, gf, ga, gd: gf - ga, sog },
    };
  });

  const teamLogo = `https://assets.nhle.com/logos/nhl/svg/${T.abbrev}_dark.svg`;
  const standingsData = rawStandings ? await section('standings', prev, () => standingsFrom(rawStandings)) : prev?.standings ?? null;

  const [lastGameData, teamStatsData, injuriesData, transactionsData, playoffsData, milestonesData] = await Promise.all([
    results.length ? section('lastGame', prev, () => buildLastGame(results, boxes)) : null,
    teamId ? section('teamStats', prev, () => teamStats(teamId, rawStandings, prev)) : null,
    section('injuries', prev, () => injuries(boxes.at(-1))),
    section('transactions', prev, transactions),
    playoffBracket(endYear),
    config.milestones?.length
      ? section('milestones', prev, () => resolveMilestones(config.milestones, { teamAbbrev: TEAM, teamLogo, standings: standingsData, schedule }))
      : [],
  ]);

  const data = {
    generatedAt: new Date().toISOString(),
    season: `${SEASON.slice(0, 4)}-${SEASON.slice(6)}`,
    team: {
      abbrev: T.abbrev,
      name: T.name,
      common: T.common,
      colors: T.colors,
      logo: teamLogo,
      site: `https://www.nhl.com/${T.nhlSlug}/`,
      espnTransactions: `https://www.espn.com/nhl/team/transactions/_/name/${T.espnAbbrev}`,
      youtube: `https://www.youtube.com/${T.youtube.handle}/videos`,
      youtubeHandle: T.youtube.handle,
    },
    lastGame: lastGameData,
    upcoming: upcoming(schedule),
    graph,
    standings: standingsData,
    teamStats: teamStatsData,
    injuries: injuriesData,
    transactions: transactionsData,
    playoffs: playoffsData,
    milestones: milestonesData ?? [],
  };

  writeJsonAtomic(latest, data);
  const tmp = join(DATA_DIR, `data.js.${process.pid}.tmp`);
  await writeFile(tmp, `window.TRACKER_DATA = ${JSON.stringify(data)};\n`);
  await rename(tmp, join(DATA_DIR, 'data.js'));
  const mNote = data.milestones.length ? `; ${data.milestones.length} tracked` : '';
  log(
    `Done. ${TEAM}: last game ${data.lastGame?.date ?? '—'} vs ${data.lastGame?.opp ?? '—'} (highlights ${data.lastGame?.highlights?.posted ? 'found' : 'not posted yet'}); ${data.upcoming.length} upcoming; ${data.injuries?.length ?? 0} out injured${mNote}.`,
  );
}

main().catch((err) => {
  log('Refresh failed:', err.stack ?? err.message);
  process.exit(1);
});
