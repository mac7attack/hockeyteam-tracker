# Hockey Team Tracker

A self-hosted season dashboard for any NHL team. Pick your team on a local configuration page and the stats page switches to that team's data and colors. It refreshes once a day at the time you choose.

## What's on the stats page

- **Stat strip:** record, points, goal differential, division rank, NHL rank, streak; goals for/against, PP and SH goals, PP% and PK% with league ranks; home, road and last-10 records and the 82-game points pace
- **Last Game:** score, date, home/away, shots, a **Game Highlights** button, Notable Achievements (hat tricks, shutouts, point streaks, team streaks, milestones from the NHL.com recap), Three Stars and a goal-by-goal Scoring Summary
- **Next 2 Weeks:** date, local time, opponent, home/away, venue and TV (national networks in the team's country plus its regional networks)
- **Season graphs:** running Points/Game and Goal Diff/Game, Shots/Game and Goals/Game
- **Injury List** and **Recent Transactions**
- **Playoff bracket:** appears from April once the NHL publishes it
- **Team colors:** the accent color, buttons, chart lines and a three-color band at the top follow the chosen team. Dark team colors (navy, black) are lightened automatically so they stay readable.

## Configuration page

Opens only on the computer running the containers: http://localhost:8097

- **Team:** all 32 NHL teams. The three blocks next to the dropdown show the team's three main colors and update as you pick.
- **Page Update time:** 12 AM to 11 PM. If the computer is off at that time, the refresh runs as soon as it's back.
- **Save** stores the settings; when the team changes, the stats page refreshes right away (15 to 60 seconds).
- **Refresh now** runs a refresh without waiting for the daily time.
- **Last refresh** shows whether the latest refresh worked and when the next one is due.

## Install

Requires Docker with Docker Compose.

```sh
git clone https://github.com/<you>/hockeyteam-tracker.git
cd hockeyteam-tracker
docker compose up -d --build
```

Then open http://localhost:8097, pick a team and save. The stats page is at http://localhost:8089.

Settings in `compose.yaml` (or a `.env` file next to it):

| Variable | Default | What it does |
|---|---|---|
| `TZ` | `America/New_York` | Time zone for the Page Update time |
| `SITE_PORT` | `8089` | Host port for the stats page |
| `CONFIG_PORT` | `8097` | Host port for the configuration page (always bound to 127.0.0.1) |
| `SITE_URL` | `http://localhost:8089` | Link to the stats page shown on the configuration page |

### Publishing with a Cloudflare tunnel

Copy `compose.override.example.yaml` to `compose.override.yaml`, set your `cloudflared` container's Docker network, and point your public hostname to `HTTP hockeyteam-tracker:8080`. Never route the configuration container through the tunnel.

## Game Highlights button

Each refresh looks for the last game's highlights video on YouTube, using public RSS feeds (no API key):

1. The team's own channel (`lib/teams.json` lists all 32): a video published within 3 days after the game whose title says "highlights" or "game recap" and names the opponent or the game date.
2. The NHL's channel ("Team vs. Team | NHL Highlights"), whose feed reaches back about one day.
3. If neither has it yet, the button opens a YouTube search for that game.

Some teams don't post full-game highlights on their own channel, so for them the button usually lands on step 2 or 3. A channel's RSS feed only lists its latest 15 videos.

## Data sources

| Section | Source |
|---|---|
| Scores, schedule, TV, standings, graphs | NHL API (`api-web.nhle.com`); final boxscores are cached in `data/cache/boxscores/` |
| Special-teams stats and ranks | NHL stats API (`api.nhle.com/stats`) |
| Milestones | The NHL.com game recap |
| Injuries, transactions | ESPN's public NHL endpoints. ESPN's estimated return dates are never shown as firm dates. |
| Highlights | YouTube RSS feeds (see above) |
| Team colors | Each club's published brand colors, in `lib/teams.json` |

If one source fails, that section keeps the previous refresh's data, and errors are written to `data/refresh.log`.

## Running without Docker

Node 22 or newer, no npm packages:

```sh
node admin.mjs      # configuration page on http://localhost:8095
node server.mjs     # stats page on http://localhost:8080 plus the daily refresh
node build.mjs      # one refresh now
```

## License

MIT. Not affiliated with the NHL or any team; team names, logos and colors belong to their owners.
