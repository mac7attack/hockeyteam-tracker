# hockeyteam-tracker

A self-hosted season dashboard for any NHL team, intended for a **public GitHub repository**. Node 22, standard library only (no npm packages), plain HTML/CSS/vanilla JS, no front-end build step.

## Privacy rules (public repo)

- Never commit personal data: no names, real domains, hostnames, IP addresses or tunnel network names. Examples use `example.com` and `my_tunnel_network`.
- Personal settings live only in `data/` and `compose.override.yaml`, both git-ignored. Never copy their contents into code, docs or commit messages.
- Before every commit, stage the changes and run this check; it must print nothing:
  `git grep --cached -n -i -E -f .privacy-terms`
  `.privacy-terms` is git-ignored and holds the owner's personal words as one regular expression; if it's missing, ask the owner before committing.
- Never push to GitHub, change the repository's visibility or create releases without the owner's explicit OK in the conversation.

## Architecture

Two containers from one image (`hockeyteam-tracker:local`), defined in `compose.yaml`. `APP` picks the entry file, `PORT` the port.

| Service | Container | Runs | Exposure |
|---|---|---|---|
| `tracker` | `hockeyteam-tracker` | `server.mjs`: static stats page (`site/` + `data/data.js`), GET/HEAD only, and the refresh scheduler | Host port `${SITE_PORT:-8089}`, or only a tunnel network via `compose.override.yaml` |
| `config` | `hockeyteam-tracker-config` | `admin.mjs`: configuration page and its JSON API | `127.0.0.1:${CONFIG_PORT:-8097}` only. Never route it through a tunnel. |

- Both mount `./data` at `/data`: `config.json` (written atomically by the config app), `status.json` and `refresh-request` (scheduler state), `data.js` (the page data), `cache/latest-<TEAM>.json` (previous refresh, per team, used when a source fails), `cache/boxscores/`, `refresh.log`.
- The scheduler checks every 15 s: a `refresh-request` file (also written by `admin.mjs` whenever data-affecting settings like `team` or `milestones` change), a team different from the last successful refresh's (refresh right away, retry every 15 min on failure), or a missed daily run (the last scheduled time `updateHour:00` in `TZ` is after the last success; retry every 30 min on failure). `build.mjs` runs as a child process.
- Config app defenses besides the localhost-only port: rejects any non-localhost `Host` header (DNS rebinding); every POST must be JSON with `X-Tracker: 1` and a localhost `Origin`. CSP allows only self plus `assets.nhle.com` images; external NHL lookups for the config page happen server-side in `admin.mjs`.
- Upstream data hosts: `api-web.nhle.com` (schedule, boxscores, standings, rosters, player stats), `api.nhle.com/stats` (special teams), `records.nhl.com` (head coach records), `forge-dapi.d3.nhle.com` (NHL.com game recaps), `site.api.espn.com` (injuries & transactions), `youtube.com` RSS (highlights), and `cdn.jsdelivr.net` (Chart.js in the stats page).

## Layout

```
build.mjs        data refresh: NHL APIs, NHL.com recap, ESPN, YouTube RSS -> data/data.js
server.mjs       stats page server + scheduler
admin.mjs        configuration page server (includes localhost-only roster/coach lookup routes)
lib/config.mjs   paths, config defaults, milestone stat definitions, validate(), atomic JSON writes
lib/nhl.mjs      shared retry fetch helper and NHL roster/player/coach record lookups
lib/teams.json   the 32 teams: abbrev, names, 3 colors (primary first), country, nhl.com slug, ESPN id/abbrev, YouTube channel id/handle
site/            stats page: index.html, app.js, styles.css, theme.js (shared with the config page)
admin/           configuration page: index.html, admin.js, admin.css
```

## Configuration model (`data/config.json`)

- `team`: a `lib/teams.json` abbrev, or null until chosen (no refresh runs without a team).
- `updateHour`: integer 0-23 (shown as 12 AM ... 11 PM), default 7.
- `milestones`: optional array (0 to 5 items, default `[]`) tracking players/coaches on the selected team toward a target number. Each item has:
  - `role`: `'coach'`, `'skater'`, or `'goalie'`
  - `id`: coach name (string) or NHL player ID (positive integer)
  - `name`: display name (string)
  - `stat`: a key from `MILESTONE_STATS[role]` in `lib/config.mjs` (e.g. `careerWins`, `careerGoals`, `seasonPoints`, `careerShutouts`, `playoffWins`)
  - `target`: integer 1-10000
  - `label`: optional custom label (string, max 80 chars, defaults to auto-generated description)

Keep the config page, `validate()` and this section in sync. **Ask the owner before adding settings.**

## Team colors

`site/theme.js` turns the team's 3 colors into CSS variables: `--c1..--c3` (raw colors: top band and config swatches), `--accent` (first non-neutral color with 3:1 contrast on the panel, else the primary lightened), `--accent-hot`, `--accent-2` (second chart line), `--on-accent` (button text). Don't hardcode team colors in CSS; use these variables.

## Game Highlights

`highlightsLink()` in `build.mjs`: team channel RSS (published within 3 days of puck drop; title has "highlight"/"game recap" and names the opponent or the date in any common format) -> NHL channel RSS (`NHL Highlights` naming both teams) -> YouTube search URL. RSS feeds list only the latest 15 videos. If a team changes its channel, update `lib/teams.json`.

## Running and testing

```powershell
docker compose up -d --build
```

- Stats page http://localhost:8089, config page http://localhost:8097. Health: `/healthz` on both.
- Rebuild with the same command after changing any file.
- Before committing, check: saving a new team on the config page refreshes the stats page and its colors; a few teams with dark primaries (TOR, PIT, UTA, LAK) stay readable; the config API rejects a foreign `Host`, a POST without `X-Tracker` and a foreign `Origin` (403); phone width (375px) has no horizontal overflow; the privacy grep prints nothing.
- Keep `README.md` current for people installing the project.
