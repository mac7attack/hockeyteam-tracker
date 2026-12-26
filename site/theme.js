// Turns a team's three colors into page colors that stay readable on the dark background.
// Used by the stats page and the configuration page.
(function () {
  const PANEL = '#16181d';
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (hex) => {
    const [r, g, b] = rgb(hex).map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
    return (x + 0.05) / (y + 0.05);
  };
  const mix = (hex, toward, amount) => {
    const a = rgb(hex);
    const b = rgb(toward);
    return '#' + a.map((v, i) => Math.round(v + (b[i] - v) * amount).toString(16).padStart(2, '0')).join('');
  };
  // Lighten a dark color until it reads on the panel (navy -> a brighter navy, black -> grey).
  // 3 is enough for bars and buttons; words need 4.5, measured on the lighter panel.
  const readable = (hex, min = 3, on = PANEL) => {
    let c = hex;
    for (let i = 0; i < 12 && contrast(c, on) < min; i++) c = mix(c, '#ffffff', 0.12);
    return c;
  };
  const isNeutral = (hex) => {
    const [r, g, b] = rgb(hex);
    return Math.max(r, g, b) - Math.min(r, g, b) < 24;
  };

  function teamTheme(colors) {
    const list = (colors || []).filter((c) => /^#[0-9a-f]{6}$/i.test(c));
    if (!list.length) return null;
    // Accent: the first non-white/black/grey color that reads on the panel, else the primary made readable.
    const chromatic = list.filter((c) => !isNeutral(c));
    const accent = chromatic.find((c) => contrast(c, PANEL) >= 3) || readable(chromatic[0] || list[0]);
    // Second line color: another team color that reads and differs from the accent; else silver.
    const second = list.filter((c) => c !== accent && contrast(c, PANEL) >= 3).find((c) => contrast(c, accent) >= 1.4) || '#a2aaad';
    return {
      c1: list[0],
      c2: list[1] || list[0],
      c3: list[2] || list[1] || list[0],
      accent,
      accentText: readable(accent, 4.5, '#1e2128'),
      accentHot: mix(accent, '#ffffff', 0.15),
      accent2: second,
      onAccent: contrast('#ffffff', accent) >= 3 ? '#ffffff' : '#111111',
    };
  }

  function applyTheme(colors, root = document.documentElement) {
    const t = teamTheme(colors);
    if (!t) return null;
    const set = (k, v) => root.style.setProperty(k, v);
    set('--c1', t.c1);
    set('--c2', t.c2);
    set('--c3', t.c3);
    set('--accent', t.accent);
    set('--accent-text', t.accentText);
    set('--accent-hot', t.accentHot);
    set('--accent-2', t.accent2);
    set('--on-accent', t.onAccent);
    return t;
  }

  window.TeamTheme = { teamTheme, applyTheme, contrast };
})();
