(function () {
  const $ = (id) => document.getElementById(id);
  const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
  let teams = [];
  let saved = null;
  let polling = null;

  const api = async (path, body) => {
    const res = await fetch(path, body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tracker': '1' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data.errors || [data.error || `Error ${res.status}`]).join(' '));
    return data;
  };

  function message(text, kind) {
    $('msg').textContent = text || '';
    $('msg').className = `msg ${kind || ''}`;
  }

  // Team colors: the three swatches, the logo and this page's accent follow the dropdown right away.
  function showTeam(abbrev) {
    const team = teams.find((t) => t.abbrev === abbrev);
    document.querySelectorAll('.swatch').forEach((s, i) => {
      const color = team ? team.colors[i] : '';
      s.querySelector('.chip').style.background = color || '';
      s.querySelector('code').textContent = color || '';
      s.title = color ? `${team.name} color ${i + 1}: ${color}` : '';
    });
    const logo = $('logo');
    if (team) {
      logo.src = `https://assets.nhle.com/logos/nhl/svg/${team.abbrev}_dark.svg`;
      logo.hidden = false;
      window.TeamTheme.applyTheme(team.colors);
    } else {
      logo.hidden = true;
    }
  }

  function renderStatus(st) {
    const rows = [];
    const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
    const team = (abbrev) => teams.find((t) => t.abbrev === abbrev)?.name ?? abbrev ?? '—';
    const label = { running: 'Refreshing…', ok: 'Up to date', error: 'Failed' }[st.state] || 'Not run yet';
    rows.push(['State', `<span class="state-${st.state || ''}">${label}</span>`]);
    if (st.team) rows.push(['Team', team(st.team)]);
    if (st.lastSuccessAt) rows.push(['Last success', when(st.lastSuccessAt)]);
    if (st.message && st.state !== 'running') rows.push(['Details', st.message]);
    if (st.nextRunAt) rows.push(['Next daily refresh', when(st.nextRunAt)]);
    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    $('status').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${k === 'State' ? v : esc(v)}</dd>`).join('');
    $('refresh').disabled = st.state === 'running' || !saved?.team;
  }

  async function poll(fast) {
    clearTimeout(polling);
    try {
      const { status } = await api('/api/state');
      renderStatus(status);
      fast = fast || status.state === 'running';
    } catch {}
    polling = setTimeout(() => poll(false), fast ? 2000 : 15000);
  }

  async function init() {
    for (let h = 0; h < 24; h++) $('hour').add(new Option(hourLabel(h), String(h)));
    const state = await api('/api/state');
    teams = state.teams;
    saved = state.config;
    teams.forEach((t) => $('team').add(new Option(t.name, t.abbrev)));
    $('team').value = saved.team || '';
    $('hour').value = String(saved.updateHour);
    showTeam(saved.team);
    if (state.siteUrl) {
      $('site-link').href = state.siteUrl;
      $('site-link').hidden = false;
    }
    renderStatus(state.status);
    poll(false);
  }

  $('team').addEventListener('change', (e) => {
    showTeam(e.target.value);
    message('Not saved yet.', '');
  });
  $('hour').addEventListener('change', () => message('Not saved yet.', ''));

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!$('team').value) return message('Pick a team first.', 'err');
    $('save').disabled = true;
    try {
      const teamChanged = saved.team !== $('team').value;
      ({ config: saved } = await api('/api/config', { team: $('team').value, updateHour: Number($('hour').value) }));
      message(teamChanged ? 'Saved. The stats page is refreshing for the new team (usually within 20 seconds).' : `Saved. The stats page refreshes daily at ${hourLabel(saved.updateHour)}.`, 'ok');
      poll(true);
    } catch (err) {
      message(err.message, 'err');
    } finally {
      $('save').disabled = false;
    }
  });

  $('refresh').addEventListener('click', async () => {
    try {
      await api('/api/refresh', {});
      message('Refresh requested. It starts within 15 seconds.', 'ok');
      poll(true);
    } catch (err) {
      message(err.message, 'err');
    }
  });

  init().catch((err) => message(`Couldn’t load settings: ${err.message}`, 'err'));
})();
