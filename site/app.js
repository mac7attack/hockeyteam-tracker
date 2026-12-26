/* global Chart */
(function () {
  const D = window.TRACKER_DATA;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ordinal = (n) => {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  };
  const signed = (n, digits = 0) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(digits);
  // Game dates are calendar dates (YYYY-MM-DD); parse at local noon so they never shift a day.
  const day = (ymd, opts) => new Date(`${ymd}T12:00:00`).toLocaleDateString(undefined, opts);

  if (!D || !D.team) {
    document.querySelector('main').innerHTML =
      '<p class="empty">No data yet. Choose a team on the configuration page (it opens on localhost on the computer running the tracker); the first refresh takes under a minute.</p>';
    return;
  }

  // ---- Team identity and colors ----
  const T = D.team;
  const US = T.abbrev;
  const theme = (window.TeamTheme && window.TeamTheme.applyTheme(T.colors)) || { accent: '#ce1126', accent2: '#a2aaad' };
  document.title = `${T.name} Tracker · ${D.season}`;
  $('team-name').textContent = T.name;
  $('season-label').textContent = `${D.season} season tracker`;
  $('team-logo').src = T.logo;
  $('team-logo').hidden = false;

  $('updated').textContent = `Updated ${new Date(D.generatedAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;

  // ---- Stat strip ----
  const s = D.standings;
  if (s) {
    const streakCls = s.streak.startsWith('W') ? 'pos' : s.streak.startsWith('L') ? 'neg' : '';
    const stats = [
      ['Record', `${s.wins}-${s.losses}-${s.otLosses}`],
      ['Points', s.points],
      ['Goal Diff', signed(s.goalDiff), s.goalDiff > 0 ? 'pos' : s.goalDiff < 0 ? 'neg' : ''],
      [`${s.divisionName} Rank`, ordinal(s.divisionRank)],
      ['NHL Rank', ordinal(s.leagueRank)],
      ['Streak', s.streak, streakCls],
    ];
    // Second row: value with the team's NHL rank, e.g. "25.0% (7th)".
    const t = D.teamStats;
    if (t) {
      const pct = (v) => `${(v * 100).toFixed(1)}%`;
      [
        ['Goals For', t.goalsFor.value, t.goalsFor.rank],
        ['Goals Against', t.goalsAgainst.value, t.goalsAgainst.rank],
      ].forEach(([l, v, r]) => stats.push([l, v, '', r]));
      const sp = t.special;
      if (sp) {
        // Say so when these are older than the rest of the page.
        const old = !sp.asOf || new Date(D.generatedAt) - new Date(sp.asOf) > 36 * 60 * 60 * 1000;
        const since = sp.asOf ? new Date(sp.asOf).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'not current';
        const note = old ? ` (${since})` : '';
        [
          ['PP Goals', sp.ppGoals.value, sp.ppGoals.rank],
          ['SH Goals', sp.shGoals.value, sp.shGoals.rank],
          ['PP%', pct(sp.ppPct.value), sp.ppPct.rank],
          ['PK%', pct(sp.pkPct.value), sp.pkPct.rank],
        ].forEach(([l, v, r]) => stats.push([l + note, v, '', r]));
      }
    }
    $('strip').innerHTML = stats
      .map(
        ([l, v, c, r]) =>
          `<div class="stat"><div class="label">${esc(l)}</div><div class="value ${c || ''}">${esc(v)}${
            r ? ` <span class="rank">(${esc(ordinal(r))})</span>` : ''
          }</div></div>`,
      )
      .join('');

    if (s.home) {
      const splits = [
        ['Home', s.home],
        ['Road', s.road],
        ['Last 10', s.lastTen],
        ['Points Pace', s.pointsPace != null ? s.pointsPace : '—', 'over 82 GP'],
      ];
      $('splits').innerHTML = splits
        .map(([l, v, note]) => `<div class="split"><span class="label">${esc(l)}</span><span class="value">${esc(v)}${note ? `<small>${esc(note)}</small>` : ''}</span></div>`)
        .join('');
    }
  }

  function renderStars(stars) {
    if (!stars || !stars.length) return '';
    return `<h3 class="section-title">Three Stars</h3><div class="stars">${stars
      .map(
        (s) => `<div class="star" aria-label="${esc(ordinal(s.star))} star">
          <span class="rank" aria-hidden="true">★${s.star}</span>
          <img src="${esc(s.headshot)}" alt="" loading="lazy" />
          <span class="who"><b>${esc(s.name)}</b><span>${esc(s.team)}</span></span>
          <span class="line">${esc(s.line)}</span></div>`,
      )
      .join('')}</div>`;
  }

  function renderScoring(game) {
    const periods = (game.scoring || []).filter((p) => p.goals.length);
    if (!periods.length && !game.shootout) return '';
    const rows = periods
      .map(
        (p) => `<div class="period"><h4>${esc(p.period)} period</h4>${p.goals
          .map((x) => {
            // Running score shown as US–OPP regardless of home/away.
            const [away, home] = x.score.split('-').map(Number);
            const us = game.home ? home : away;
            const opp = game.home ? away : home;
            const ours = x.team === US;
            const assists = x.assists.length ? x.assists.map((a) => `${a.name} (${a.total})`).join(', ') : 'Unassisted';
            return `<div class="goal ${ours ? '' : 'opp'}">
              <span class="t">${esc(x.time)}</span>
              <span class="who"><span class="team-ab">${esc(x.team)}</span><b>${esc(x.scorer)} (${x.scorerTotal})</b>${x.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join('')}<span class="ast">${esc(assists)}</span></span>
              <span class="sc">${us}–${opp}</span>
            </div>`;
          })
          .join('')}</div>`,
      )
      .join('');
    const so = game.shootout
      ? `<div class="period"><h4>Shootout</h4>${game.shootout
          .map((a) => `<div class="goal ${a.team === US ? '' : 'opp'}"><span class="t"></span><span class="who"><span class="team-ab">${esc(a.team)}</span><b>${esc(a.shooter)}</b></span><span class="sc">${a.result === 'goal' ? (a.winner ? 'Winner' : 'Goal') : a.result === 'save' ? 'Saved' : 'Miss'}</span></div>`)
          .join('')}</div>`
      : '';
    return `<h3 class="section-title">Scoring Summary</h3><div class="scoring">${rows}${so}</div>`;
  }

  // ---- Milestone Watch (above Last Game; hidden when none configured) ----
  const milestones = D.milestones || [];
  if (milestones.length) {
    $('milestones').classList.remove('hidden');
    $('milestones-body').innerHTML = `<div class="milestone-cards ${milestones.length === 1 ? 'single' : ''}">${milestones
      .map((m) => {
        const sub = m.isCoach ? 'Head Coach' : [m.number != null ? `#${m.number}` : '', m.position].filter(Boolean).join(' · ');
        const statusHtml = m.reached
          ? `<span class="pill win">Milestone Reached</span>`
          : `<b>${esc(m.remaining.toLocaleString('en-US'))} to go</b> <span class="m-pct">· ${esc(m.pct.toFixed(1))}%</span>`;
        const paceHtml = m.pace?.etaText
          ? `<span class="m-pace"><b>${esc(m.pace.etaText)}</b>${m.pace.rateText ? ` <span>${esc(m.pace.rateText)}</span>` : ''}</span>`
          : '';
        return `<article class="m-card ${m.reached ? 'reached' : ''}">
          <div class="m-head">
            <img class="m-avatar ${m.isCoach ? 'coach' : ''}" src="${esc(m.headshot)}" alt="" loading="lazy" />
            <div class="m-who">
              <div class="m-name"><b>${esc(m.name)}</b>${sub ? `<span class="m-sub">${esc(sub)}</span>` : ''}</div>
              <div class="m-title">${esc(m.title)}</div>
            </div>
            <div class="m-nums" aria-label="${esc(m.current)} of ${esc(m.target)}">
              <span class="m-cur">${esc(m.current.toLocaleString('en-US'))}</span><span class="m-tgt"> / ${esc(m.target.toLocaleString('en-US'))}</span>
            </div>
          </div>
          <div class="m-bar" role="progressbar" aria-valuenow="${esc(m.current)}" aria-valuemin="0" aria-valuemax="${esc(m.target)}" aria-label="${esc(m.name)} ${esc(m.title)}">
            <span class="m-fill" style="width:${Math.max(0, Math.min(100, m.pct))}%"></span>
          </div>
          <div class="m-foot">
            <span class="m-rem">${statusHtml}</span>
            ${paceHtml}
          </div>
        </article>`;
      })
      .join('')}</div>`;
  }

  // ---- Last game ----
  const g = D.lastGame;
  if (g) {
    const usScore = `<span class="${g.gf > g.ga ? 'w' : 'l'}">${esc(US)} ${g.gf}</span>`;
    const opp = `<span class="${g.ga > g.gf ? 'w' : 'l'}">${g.ga} ${esc(g.opp)}</span>`;
    const suffix = g.period === 'OT' ? ' (OT)' : g.period === 'SO' ? ' (SO)' : '';
    const resultCls = g.decision === 'W' ? 'win' : 'loss';
    const resultTxt = g.decision === 'W' ? 'Win' : g.decision === 'OTL' ? `${g.period} loss` : 'Loss';
    const icons = { 'hat-trick': '🎩', shutout: '🧱', 'point-streak': '🔥', 'team-streak': '🌀', milestone: '⭐' };
    const hlLabel = 'Game Highlights';
    const hlTitle = g.highlights.posted
      ? `Watch on YouTube: ${g.highlights.title || 'this game’s highlights'}`
      : 'Highlights video not found yet — opens a YouTube search for this game';
    $('last-game-body').innerHTML = `
      <div class="score-row">
        <div class="score">${usScore} - ${opp}${suffix}</div>
        <a class="btn-hl" href="${esc(g.highlights.url)}" target="_blank" rel="noopener" title="${esc(hlTitle)}">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>${hlLabel}
        </a>
      </div>
      <div class="meta">
        <span class="pill ${resultCls}">${esc(resultTxt)}</span>
        <span>${esc(day(g.date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }))}</span>
        <span>${g.home ? 'Home' : 'Away'} ${g.home ? 'vs' : '@'} ${esc(g.oppName)}</span>
        <span>Shots ${g.sog}–${g.oppSog}</span>
      </div>
      <h3>Notable Achievements</h3>
      ${
        g.achievements.length
          ? `<ul class="achievements">${g.achievements.map((a) => `<li><span class="ico" aria-hidden="true">${icons[a.type] || '•'}</span><span>${esc(a.text)}</span></li>`).join('')}</ul>`
          : '<p class="empty">No hat tricks, shutouts or streaks this game.</p>'
      }
      ${renderStars(g.threeStars)}
      ${renderScoring(g)}`;
  } else {
    $('last-game-body').innerHTML = `<p class="empty">The ${esc(D.season)} season hasn’t started yet.</p>`;
  }

  // ---- Next 2 weeks ----
  const games = D.upcoming || [];
  $('schedule-body').innerHTML = games.length
    ? `<ul class="games">${games
        .map((x) => {
          const start = new Date(x.startTimeUTC);
          const time = x.tbd ? 'TBD' : start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
          const date = start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
          const tv = x.tv.length ? x.tv.map((n) => `<span class="pill">${esc(n)}</span>`).join('') : '<span class="pill">TV TBA</span>';
          return `<li class="game">
            <div class="when"><b>${esc(date)}</b><span>${esc(time)}</span></div>
            <img src="${esc(x.oppLogo)}" alt="" loading="lazy" />
            <div class="opp"><b>${x.home ? 'vs' : '@'} ${esc(x.oppName)}</b><span><span class="ha ${x.home ? 'home' : 'away'}">${x.home ? 'HOME' : 'AWAY'}</span> · ${esc(x.venue)}</span></div>
            <div class="tv" aria-label="TV">${tv}</div>
          </li>`;
        })
        .join('')}</ul>`
    : '<p class="empty">No games in the next two weeks.</p>';

  // ---- Season graph ----
  const pts = D.graph || [];
  if (pts.length && window.Chart) {
    Chart.defaults.color = '#9aa0ab';
    Chart.defaults.font.family = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const grid = 'rgba(255,255,255,0.06)';
    const line = (label, values, color, axis) => ({
      label, data: values, borderColor: color, backgroundColor: color, yAxisID: axis, tension: 0.25, pointRadius: 2, borderWidth: 2.5,
    });
    const gameTitle = (items) => {
      const p = pts[items[0].dataIndex];
      const res = p.decision === 'W' ? 'W' : p.decision === 'OTL' ? `${p.period} L` : 'L';
      return `Game ${p.gp} · ${day(p.date, { month: 'short', day: 'numeric' })} ${p.home ? 'vs' : '@'} ${p.opp} — ${res} ${p.gf}-${p.ga}`;
    };
    const makeChart = (canvas, datasets, formatLabel, gameLine, totalsLine, scales) =>
      new Chart(canvas, {
        type: 'line',
        data: { labels: pts.map((p) => p.gp), datasets },
        options: {
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 24 } },
            tooltip: {
              backgroundColor: '#1e2128',
              borderColor: '#2b2f38',
              borderWidth: 1,
              padding: 12,
              titleColor: '#f2f3f5',
              callbacks: {
                title: gameTitle,
                label: (item) => ` ${formatLabel(item.datasetIndex, item.parsed.y)}`,
                afterBody: (items) => {
                  const p = pts[items[0].dataIndex];
                  return ['', `This game: ${gameLine(p)}`, `Season totals: ${totalsLine(p)} in ${p.gp} GP`];
                },
              },
            },
          },
          scales: { x: { title: { display: true, text: 'Game #' }, grid: { color: grid } }, ...scales },
        },
      });

    // Chart 1: Points per game and goal differential per game (same scale).
    makeChart(
      $('chart-results'),
      [line('Points / Game', pts.map((p) => p.ppg), theme.accent, 'y'), line('Goal Diff / Game', pts.map((p) => p.gdpg), theme.accent2, 'y')],
      (i, v) => (i === 0 ? `Points/Game: ${v.toFixed(2)}` : `Goal Diff/Game: ${signed(v, 2)}`),
      (p) => `${p.points} pts · ${p.gf} GF / ${p.ga} GA`,
      (p) => `${p.totals.points} pts · ${signed(p.totals.gd)} GD (${p.totals.gf}-${p.totals.ga})`,
      { y: { title: { display: true, text: 'Per game' }, grid: { color: grid } } },
    );

    // Chart 2: Shots per game (white, left axis) and goals per game (right axis).
    const gpg = pts.map((p) => p.gpg);
    makeChart(
      $('chart-offense'),
      [line('Shots / Game', pts.map((p) => p.spg), '#ffffff', 'y'), line('Goals / Game', gpg, theme.accent, 'y2')],
      (i, v) => (i === 0 ? `Shots/Game: ${v.toFixed(1)}` : `Goals/Game: ${v.toFixed(2)}`),
      (p) => `${p.sog} shots · ${p.gf} goals`,
      (p) => `${p.totals.sog} shots · ${p.totals.gf} goals`,
      {
        y: { position: 'left', title: { display: true, text: 'Shots per game' }, grid: { color: grid } },
        y2: { position: 'right', title: { display: true, text: 'Goals per game' }, grid: { drawOnChartArea: false } },
      },
    );
  } else {
    document.querySelectorAll('#graphs .chart-wrap').forEach((w) => {
      w.innerHTML = '<p class="empty">The graphs start after the first game of the season.</p>';
    });
  }

  // ---- Playoff bracket (appears once the playoffs start) ----
  if (D.playoffs && D.playoffs.length) {
    $('playoffs').classList.remove('hidden');
    const rounds = [1, 2, 3, 4];
    const names = { 1: 'First Round', 2: 'Second Round', 3: 'Conference Final', 4: 'Stanley Cup Final' };
    const teamRow = (t, s) =>
      t
        ? `<div class="row ${s.winnerAbbrev && s.winnerAbbrev !== t.abbrev ? 'out' : ''}"><span class="seed">${esc(t.seed || '')}</span><img src="${esc(t.logo)}" alt="" /><span>${esc(t.name)}</span><span class="wins">${t.wins}</span></div>`
        : '<div class="row out"><span class="seed"></span><span>TBD</span></div>';
    $('playoffs-body').innerHTML = `<div class="bracket">${rounds
      .map((r) => {
        const list = D.playoffs.filter((x) => x.round === r);
        return `<div class="round"><h3>${names[r]}</h3>${
          list.length
            ? list
                .map((x) => `<div class="series ${[x.top, x.bottom].some((t) => t && t.abbrev === US) ? 'ours' : ''}">${teamRow(x.top, x)}${teamRow(x.bottom, x)}</div>`)
                .join('')
            : '<p class="empty">TBD</p>'
        }</div>`;
      })
      .join('')}</div>`;
  }

  // ---- Injuries ----
  const inj = D.injuries || [];
  $('injuries-body').innerHTML = inj.length
    ? `<table><thead><tr><th>Player</th><th>Injury</th><th>Expected Return</th></tr></thead><tbody>${inj
        .map((i) => `<tr><td>${esc(i.name)}<span class="pos">${esc(i.position)}</span></td><td>${esc(i.injury)}</td><td>${esc(i.expectedReturn)}</td></tr>`)
        .join('')}</tbody></table>`
    : '<p class="empty">No players currently out.</p>';

  // ---- Transactions ----
  const tx = D.transactions || [];
  $('transactions-body').innerHTML = tx.length
    ? `<ul class="tx">${tx
        .map((t) => `<li><time datetime="${esc(t.date)}">${esc(new Date(t.date).toLocaleDateString(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' }))}</time><span>${esc(t.text)}</span></li>`)
        .join('')}</ul>`
    : '<p class="empty">No recent transactions.</p>';

  // ---- Sources (footer only) ----
  const sources = [
    ['NHL API (api-web.nhle.com) — scores, schedule, boxscores, standings, graph data', `https://api-web.nhle.com/v1/club-schedule-season/${US}/now`],
    [`${T.site.replace(/^https:\/\/www\./, '').replace(/\/$/, '')} — team site`, T.site],
  ];
  if (g && g.recap && g.recap.url) sources.push([`NHL.com game review: “${g.recap.headline}”`, g.recap.url]);
  if (milestones.some((m) => m.isCoach)) sources.push(['NHL Records API (records.nhl.com) — head coach career and franchise records', 'https://records.nhl.com/records/coach-records']);
  sources.push(
    ['ESPN NHL injury report', 'https://www.espn.com/nhl/injuries'],
    [`ESPN ${T.common} transactions report`, T.espnTransactions],
    [`${T.name} on YouTube (${T.youtubeHandle}) — game highlights`, T.youtube],
  );
  $('sources').innerHTML = sources.map(([t, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('');
})();
