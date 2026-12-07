(function () {
  const $ = (id) => document.getElementById(id);
  const hourLabel = (h) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 ? 'AM' : 'PM'}`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let teams = [];
  let saved = null;
  let milestoneStats = {};
  let maxMilestones = 5;
  let people = { coaches: [], skaters: [], goalies: [] };
  let peopleTeam = '';
  let peopleLoading = false;
  let drafts = [];
  const statsCache = new Map();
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

  const allPeople = () => [...people.coaches, ...people.skaters, ...people.goalies];
  const personKey = (role, id) => `${role}:${id}`;
  const findPerson = (role, id) => allPeople().find((p) => p.role === role && String(p.id) === String(id)) || null;

  async function loadPeople(abbrev) {
    peopleTeam = abbrev;
    if (!abbrev) {
      people = { coaches: [], skaters: [], goalies: [] };
      renderMilestones();
      return;
    }
    peopleLoading = true;
    renderMilestones();
    try {
      const data = await api(`/api/people?team=${encodeURIComponent(abbrev)}`);
      if (peopleTeam !== abbrev) return;
      people = data;
      for (const c of people.coaches) {
        if (c.stats) statsCache.set(personKey('coach', c.id), c.stats);
      }
    } catch (err) {
      if (peopleTeam !== abbrev) return;
      people = { coaches: [], skaters: [], goalies: [] };
      message(err.message, 'err');
    } finally {
      if (peopleTeam === abbrev) {
        peopleLoading = false;
        renderMilestones();
        drafts.forEach((d, idx) => ensureStats(d, idx));
      }
    }
  }

  async function ensureStats(draft, idx) {
    if (!draft.role || !draft.id) return;
    const key = personKey(draft.role, draft.id);
    if (statsCache.has(key)) {
      updateHint(idx);
      return;
    }
    if (draft.role === 'coach') return;
    try {
      const data = await api(`/api/player-stats?id=${encodeURIComponent(draft.id)}&role=${encodeURIComponent(draft.role)}`);
      statsCache.set(key, data.stats || {});
      updateHint(idx);
    } catch {}
  }

  function formatHint(draft) {
    const key = personKey(draft.role, draft.id);
    const stats = statsCache.get(key);
    const defs = milestoneStats[draft.role] || [];
    const def = defs.find((s) => s.key === draft.stat);
    if (!stats || !def) return '';
    const current = Number(stats[def.key] ?? 0);
    const target = Number(draft.target);
    if (!Number.isInteger(target) || target < 1) return `Currently at ${current.toLocaleString('en-US')} ${def.unit}.`;
    const diff = target - current;
    if (diff <= 0) return `Currently at ${current.toLocaleString('en-US')} ${def.unit} — already reached!`;
    return `Currently at ${current.toLocaleString('en-US')} ${def.unit} — ${diff.toLocaleString('en-US')} to go.`;
  }

  function updateHint(idx) {
    const el = document.querySelector(`[data-hint="${idx}"]`);
    if (el && drafts[idx]) el.textContent = formatHint(drafts[idx]);
  }

  function defaultTarget(role, stat, stats) {
    const cur = Number(stats?.[stat] ?? 0);
    if (cur <= 0) return stat.startsWith('season') ? 30 : 100;
    const step = cur >= 400 ? 100 : cur >= 100 ? 50 : cur >= 20 ? 10 : 5;
    return Math.ceil((cur + 1) / step) * step;
  }

  function personOptionsHtml(draft) {
    const groups = [
      ['Head Coach', people.coaches],
      ['Forwards', people.skaters.filter((p) => p.group === 'Forwards')],
      ['Defense', people.skaters.filter((p) => p.group === 'Defense')],
      ['Goalies', people.goalies],
    ];
    const selectedKey = draft.role && draft.id ? personKey(draft.role, draft.id) : '';
    let found = false;
    let html = '<option value="">Choose a coach or player…</option>';
    for (const [label, list] of groups) {
      if (!list.length) continue;
      html += `<optgroup label="${esc(label)}">`;
      for (const p of list) {
        const val = personKey(p.role, p.id);
        const sel = val === selectedKey ? ' selected' : '';
        if (sel) found = true;
        const suffix = p.role === 'coach' ? ' (Head Coach)' : ` (#${p.number ?? '—'} · ${p.position})`;
        html += `<option value="${esc(val)}"${sel}>${esc(p.name)}${esc(suffix)}</option>`;
      }
      html += '</optgroup>';
    }
    // Preserve a previously saved player/coach even if currently off the active roster (e.g. IR).
    if (selectedKey && !found && draft.name) {
      html += `<optgroup label="Saved"><option value="${esc(selectedKey)}" selected>${esc(draft.name)} (${esc(draft.role)})</option></optgroup>`;
    }
    return html;
  }

  function statOptionsHtml(draft) {
    const defs = milestoneStats[draft.role] || [];
    if (!defs.length) return '<option value="">Pick a person first…</option>';
    return defs
      .map((s) => `<option value="${esc(s.key)}"${s.key === draft.stat ? ' selected' : ''}>${esc(s.label)}</option>`)
      .join('');
  }

  function renderMilestones() {
    const list = $('milestones-list');
    const hasTeam = Boolean($('team').value);
    $('add-milestone').disabled = !hasTeam || peopleLoading || drafts.length >= maxMilestones;
    $('max-milestones').textContent = String(maxMilestones);

    if (!hasTeam) {
      list.innerHTML = '<p class="empty-note">Choose a team first to load its head coach and active roster.</p>';
      return;
    }
    if (peopleLoading && !allPeople().length) {
      list.innerHTML = '<p class="empty-note">Loading head coach and roster…</p>';
      return;
    }
    if (!drafts.length) {
      list.innerHTML = '<p class="empty-note">No records tracked yet. Click <b>+ Add tracker</b> to follow a player or coach milestone.</p>';
      return;
    }

    list.innerHTML = drafts
      .map((d, idx) => {
        const defs = milestoneStats[d.role] || [];
        const def = defs.find((s) => s.key === d.stat);
        const placeholder = def && d.target ? `${Number(d.target).toLocaleString('en-US')} ${def.label}` : 'Auto-generated title';
        return `<div class="milestone-item" data-idx="${idx}">
          <div class="milestone-top">
            <span class="milestone-num">Tracker #${idx + 1}</span>
            <button type="button" class="btn-remove" data-remove="${idx}" aria-label="Remove tracker ${idx + 1}">Remove</button>
          </div>
          <div class="milestone-grid">
            <div class="m-field">
              <label for="m-person-${idx}">Coach or Player</label>
              <select id="m-person-${idx}" data-field="person" data-idx="${idx}">${personOptionsHtml(d)}</select>
            </div>
            <div class="m-field">
              <label for="m-stat-${idx}">Record Type</label>
              <select id="m-stat-${idx}" data-field="stat" data-idx="${idx}" ${d.role ? '' : 'disabled'}>${statOptionsHtml(d)}</select>
            </div>
            <div class="m-field m-target">
              <label for="m-target-${idx}">Target Number</label>
              <input id="m-target-${idx}" type="number" min="1" max="10000" step="1" value="${esc(d.target ?? '')}" data-field="target" data-idx="${idx}" placeholder="e.g. 500" />
            </div>
            <div class="m-field">
              <label for="m-label-${idx}">Custom Label <span class="opt">(optional)</span></label>
              <input id="m-label-${idx}" type="text" maxlength="80" value="${esc(d.label ?? '')}" data-field="label" data-idx="${idx}" placeholder="${esc(placeholder)}" />
            </div>
          </div>
          <p class="m-hint" data-hint="${idx}">${esc(formatHint(d))}</p>
        </div>`;
      })
      .join('');
  }

  $('add-milestone').addEventListener('click', () => {
    if (drafts.length >= maxMilestones) return;
    const first = people.coaches[0] || people.skaters[0] || people.goalies[0];
    if (first) {
      const defStat = milestoneStats[first.role]?.[0]?.key || '';
      const stats = statsCache.get(personKey(first.role, first.id));
      const item = {
        role: first.role,
        id: first.id,
        name: first.name,
        stat: defStat,
        target: defaultTarget(first.role, defStat, stats),
        label: '',
      };
      drafts.push(item);
      renderMilestones();
      ensureStats(item, drafts.length - 1);
    } else {
      drafts.push({ role: '', id: '', name: '', stat: '', target: '', label: '' });
      renderMilestones();
    }
    message('Not saved yet.', '');
  });

  $('milestones-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove]');
    if (!btn) return;
    drafts.splice(Number(btn.dataset.remove), 1);
    renderMilestones();
    message('Not saved yet.', '');
  });

  $('milestones-list').addEventListener('change', (e) => {
    const el = e.target;
    const idx = Number(el.dataset.idx);
    const field = el.dataset.field;
    if (!Number.isInteger(idx) || !drafts[idx]) return;
    const d = drafts[idx];
    if (field === 'person') {
      const val = el.value;
      if (!val) {
        d.role = '';
        d.id = '';
        d.name = '';
        d.stat = '';
      } else {
        const sep = val.indexOf(':');
        const role = val.slice(0, sep);
        const rawId = val.slice(sep + 1);
        const id = role === 'coach' ? rawId : Number(rawId);
        const found = findPerson(role, id);
        const roleChanged = d.role !== role;
        d.role = role;
        d.id = id;
        d.name = found ? found.name : d.name;
        if (roleChanged || !milestoneStats[role]?.some((s) => s.key === d.stat)) {
          d.stat = milestoneStats[role]?.[0]?.key || '';
        }
        const cached = statsCache.get(personKey(d.role, d.id));
        if (cached && (!d.target || roleChanged)) d.target = defaultTarget(d.role, d.stat, cached);
      }
      renderMilestones();
      ensureStats(d, idx);
    } else if (field === 'stat') {
      d.stat = el.value;
      const cached = statsCache.get(personKey(d.role, d.id));
      if (cached) d.target = defaultTarget(d.role, d.stat, cached);
      renderMilestones();
    }
    message('Not saved yet.', '');
  });

  $('milestones-list').addEventListener('input', (e) => {
    const el = e.target;
    const idx = Number(el.dataset.idx);
    const field = el.dataset.field;
    if (!Number.isInteger(idx) || !drafts[idx]) return;
    if (field === 'target') {
      drafts[idx].target = el.value === '' ? '' : Number(el.value);
      updateHint(idx);
      const def = (milestoneStats[drafts[idx].role] || []).find((s) => s.key === drafts[idx].stat);
      const labelEl = $(`m-label-${idx}`);
      if (labelEl && def && drafts[idx].target) {
        labelEl.placeholder = `${Number(drafts[idx].target).toLocaleString('en-US')} ${def.label}`;
      }
      message('Not saved yet.', '');
    } else if (field === 'label') {
      drafts[idx].label = el.value;
      message('Not saved yet.', '');
    }
  });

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
    milestoneStats = state.milestoneStats || {};
    maxMilestones = state.maxMilestones || 5;
    drafts = (saved.milestones || []).map((m) => ({ ...m }));
    teams.forEach((t) => $('team').add(new Option(t.name, t.abbrev)));
    $('team').value = saved.team || '';
    $('hour').value = String(saved.updateHour);
    showTeam(saved.team);
    if (state.siteUrl) {
      $('site-link').href = state.siteUrl;
      $('site-link').hidden = false;
    }
    renderStatus(state.status);
    await loadPeople(saved.team || '');
    poll(false);
  }

  $('team').addEventListener('change', (e) => {
    const nextTeam = e.target.value;
    showTeam(nextTeam);
    const cleared = drafts.length > 0 && nextTeam !== saved?.team;
    if (cleared) drafts = [];
    loadPeople(nextTeam);
    message(cleared ? 'Cleared tracked records from the previous team. Save to apply.' : 'Not saved yet.', '');
  });
  $('hour').addEventListener('change', () => message('Not saved yet.', ''));

  $('form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!$('team').value) return message('Pick a team first.', 'err');
    const payloadMilestones = drafts.map((d) => ({
      role: d.role,
      id: d.role === 'coach' ? String(d.id || '') : Number(d.id),
      name: String(d.name || ''),
      stat: d.stat,
      target: Number(d.target),
      label: String(d.label || '').trim(),
    }));
    $('save').disabled = true;
    try {
      const res = await api('/api/config', {
        team: $('team').value,
        updateHour: Number($('hour').value),
        milestones: payloadMilestones,
      });
      saved = res.config;
      drafts = (saved.milestones || []).map((m) => ({ ...m }));
      renderMilestones();
      message(
        res.refreshing
          ? 'Saved. The stats page is refreshing with your changes (usually within 20 seconds).'
          : `Saved. The stats page refreshes daily at ${hourLabel(saved.updateHour)}.`,
        'ok',
      );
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
