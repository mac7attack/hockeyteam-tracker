# Hockey Team Tracker

A self-hosted season dashboard for any NHL team. Pick your team on a local configuration page and the stats page switches to that team's data and colors. It refreshes once a day at the time you choose.

## What's on the stats page

- **Stat strip:** record, points, goal differential, division rank, NHL rank and streak; goals for, goals against, power-play goals, short-handed goals, PP% and PK%, each with its NHL rank; home, road and last-10 records and the 82-game points pace
- **Milestone Watch (optional):** appears above Last Game when configured on the settings page; tracks up to 5 players or the head coach on the selected team toward a target number (career, franchise, season or playoff stats) with a progress bar and projected pace
- **Last Game:** score, date, home/away, shots, a **Game Highlights** button, Notable Achievements (hat tricks, shutouts, player point streaks of 3+ games, team win and point streaks, milestones from the NHL.com game recap), Three Stars and a goal-by-goal Scoring Summary
- **Next 2 Weeks:** date, time (in the viewer's time zone), opponent, home/away, arena and TV (national networks in the team's country plus the team's regional networks)
- **Season graphs:** running Points/Game and Goal Diff/Game; Shots/Game and Goals/Game
- **Injury List:** players listed by ESPN who didn't play in the last game. ESPN's estimated return dates are never shown as firm dates.
- **Recent Transactions:** the team's last 20, from ESPN
- **Playoff bracket:** appears from April 1 once the NHL publishes it
- **Team colors:** the accent color (Game Highlights button, stat-strip border, Points/Game, Goal Diff/Game and Goals/Game lines, HOME labels and the team's goals in the Scoring Summary) and a band with the team's three colors at the top of the page follow the chosen team. A team color too dark to read on the dark background is lightened automatically.

## Configuration page

Opens only on the computer running the containers: http://localhost:8097

- **Team:** all 32 NHL teams. The three blocks next to the dropdown show the team's three main colors and update as you pick.
- **Page Update time:** 12 AM to 11 PM, in the time zone set by `TZ` (below). If the tracker isn't running at that time (for example, the computer was off), the refresh runs as soon as it starts again.
- **Record & Milestone Trackers (optional):** add up to 5 trackers for the selected team's head coach or active skaters/goalies. Pick a person, record type (career, franchise, season or playoff), target number (with the current total shown live as a hint) and an optional custom label.
- **Save** stores the settings. When the team or tracked milestones change, the stats page refreshes right away, usually within 20 seconds.
- **Refresh now** runs a refresh within 15 seconds without waiting for the daily time.
- **Last refresh** shows whether the latest refresh worked, its details and when the next daily refresh is due.

Nothing is refreshed until a team is chosen and saved.

## Install

Requires Git and Docker with Docker Compose. The first build downloads the Node.js base image.

```sh
git clone https://github.com/mac7attack/hockeyteam-tracker.git
cd hockeyteam-tracker
docker compose up -d --build
```

Then open http://localhost:8097, pick a team and save. The stats page is at http://localhost:8089.

**Linux:** the containers save settings and data in the `data` folder as user ID 1000. If your user ID isn't 1000 (check with `id -u`), set `PUID` and `PGID` to your IDs in a `.env` file (below) before starting.

### Optional settings

Put any of these in a file named `.env` next to `compose.yaml`, one per line (for example `TZ=America/Chicago`), then run `docker compose up -d` again.

| Variable | Default | What it does |
|---|---|---|
| `TZ` | `America/New_York` | Time zone for the Page Update time ([list of names](https://en.wikipedia.org/wiki/List_of_tz_database_time_zones)) |
| `SITE_PORT` | `8089` | Host port for the stats page. If you change it, also change `SITE_URL`. |
| `CONFIG_PORT` | `8097` | Host port for the configuration page (always bound to 127.0.0.1) |
| `SITE_URL` | `http://localhost:8089` | Address of the stats page, shown as a link on the configuration page |
| `PUID`, `PGID` | `1000` | User and group IDs the containers run as (see Linux above) |

### Publishing with a Cloudflare tunnel

Copy `compose.override.example.yaml` to `compose.override.yaml` and replace `my_tunnel_network` with your `cloudflared` container's Docker network. This removes the stats page's host port, so set `SITE_URL` to your public address. In Cloudflare, point your public hostname to `HTTP hockeyteam-tracker:8080`. Never route the configuration container (`hockeyteam-tracker-config`) through the tunnel.

## Game Highlights button

Each refresh looks for the last game's highlights video on YouTube, using public RSS feeds (no API key):

1. The team's own channel (`lib/teams.json` lists all 32): a video published within 3 days after the game starts, whose title says "highlights" or "game recap" and names the opponent or the game date.
2. The NHL's channel: a video titled like "Jets vs. Mammoth | NHL Highlights | Dec 2, 2026" that names both teams.
3. If neither has it, the button opens a YouTube search for that game.

The link is chosen when the page refreshes, so a video posted after the daily refresh shows up at the next one (or use **Refresh now**). An RSS feed lists only a channel's latest 15 videos; for the NHL's busy channel that's usually less than a day. Some teams don't post game highlights on their own channel, so for them the button often lands on step 2 or 3.

## Data sources

| Section | Source |
|---|---|
| Scores, schedule, TV, standings, graphs, Three Stars, scoring, rosters, player stats | NHL API (`api-web.nhle.com`); final boxscores are cached in `data/cache/boxscores/` |
| Head coach career and franchise records | NHL Records API (`records.nhl.com`) |
| PP/SH goals, PP% and PK% with ranks | NHL stats API (`api.nhle.com/stats`) |
| Milestones | The NHL.com game recap |
| Injuries, transactions | ESPN's public NHL data |
| Highlights | YouTube RSS feeds (see above) |
| Team colors | Each club's brand colors, in `lib/teams.json`. Detroit, Tampa Bay and Toronto have two official colors, so white or black is listed as the third. |
| Logos and player photos | NHL's image server (`assets.nhle.com`) |
| Graphs | [Chart.js](https://www.chartjs.org/), loaded by the viewer's browser from jsDelivr |

If one of the last-game, standings, team-stats, injury or transaction sources fails, that section keeps the previous refresh's data. If the NHL schedule can't be loaded, the whole page keeps the previous refresh. Refresh output and errors are written to `data/refresh.log`, and the configuration page shows the latest result.

## Running without Docker

Node.js 22 or newer, no npm packages. Run each in its own terminal:

```sh
node admin.mjs      # configuration page on http://localhost:8095
node server.mjs     # stats page on http://localhost:8080, plus the daily refresh
```

`node build.mjs` runs one refresh immediately. Without Docker, the Page Update time uses the computer's time zone.

## Change Notes

### 2026-12-07
- **Record & Milestone Tracker:** Track up to 5 players (skaters or goalies) or the head coach on the selected team toward career, franchise, season, or playoff milestones. Pick people, record types, target numbers (with live current totals), and optional custom labels on the configuration page; progress bars and projected pace estimates appear in a new **Milestone Watch** section above Last Game.
- **Streamlined data refresh:** Deduplicated the `/standings/now` request, parallelized independent data fetches, extracted shared NHL/Records API lookups into `lib/nhl.mjs`, and made fallback cache writes atomic.
- **Auto-refresh on milestone updates:** Saving milestone changes on the configuration page triggers an immediate refresh just like changing teams.
- **Docs & config cleanup:** Consolidated agent docs into `AGENTS.md` (with `CLAUDE.md` pointing to it) and added `.env.example`.

### 2026-12-03
- **Initial release:** Self-hosted season dashboard for all 32 NHL teams with team-colored theming, stat strip and splits, Last Game summary with YouTube highlights, Next 2 Weeks schedule, season graphs, injuries, transactions, playoff bracket, daily scheduler, and localhost-only configuration page.
- Added `PUID`/`PGID` support for Linux Docker installs.

## License

MIT. Not affiliated with the NHL, ESPN, YouTube or any team; team names, logos and colors belong to their owners.
