# NFL Fun Slips (formerly the NFL Prop Ranking Engine)

**What this is now (15 Oct):** a weekly page with one £5 six-fold for the
early Sunday games and one for the late games, built to land about 1 time
in 20-25 and to go close most weeks. It is for fun. No edge is claimed.

Why: graded at real prices, the projection model's picks lost 4.2%, every
over lost 11.7% and every under 0.9% (712 priced props, week 5). The model is
less accurate than the books' line on every stat. So the slips don't use
it; see "Fun slips" below.

Weekly pipeline: pull nflverse stats and this week's schedule, pull prop
lines for the early and late games from The Odds API, build the fun slips,
publish the page, and log everything to SQLite so Tuesday's grading can
check it. The projection and ranking still run and are logged, for interest.

## The app: build, place and follow bets (site/tracker.html)

Dan's one place for bets, on his home screen as "My bets". Three tabs, each with
its own address (`#today`, `#build`, `#history`):

- **Today** has the bets that are on, one card each (the pin keeps one above the
  others until it settles), then accas already built for
  today's games, then what finished today or yesterday. The first ready-made one is
  the likeliest six that pay 20/1 or more (**Change** sets the picks, odds, kick-off
  and bets it can use); the other is the goals report's Over 1.5 acca. If nothing
  good reaches the odds, it says so. Once one is placed it isn't offered again
  that day.
- **Build** lists every bet for picking his own, with a bar showing how close the
  picks are to the odds he wants, and fills the rest if asked. A switch at the top
  does the same for the Over 1.5 acca: every game, best form first on the goals
  report's score (not the price), up to SpreadEx's 20. **Fill to 20** takes the report's
  picks first, then the best form left at 3pm, and skips any shorter than 1/10.
  Nothing comes off a slip unless he takes it off, and filling up doesn't bring
  back what he removed. A slip takes one bet a game, so games already on it are
  listed apart as swaps (`tests/acca.test.cjs`).
- **History** has every settled bet by month, with the profit or loss.

A slip (`#acca`, `#over15`) shows the total, the return and each pick's form, with
swap and remove. **Open in SpreadEx** loads the picks in its phone app, or on its
website without the app; Dan sets the stake and places it. Back in the app, "Is it on?" saves it with the stake and return, and it's
followed from then on with no screenshot.

- `site/acca.js` is Today's ready-made accas, Build and the slips; `site/builder.js`
  chooses the bets; `site/prices.js` gets SpreadEx's prices (passcode only, never
  published). The games and form are in `goals/today.json`, written by the goals
  report. How bets are chosen: `football_goals/README.md`, "Building accas".
- Prices are checked by themselves once a day, on the first look at Today, and again
  when a slip is opened.
- `site/history.js` writes each result down on the phone when it settles
  (`bet-results-v1`), as bets drop out of `bets.json` after 10 days. Older ones are
  looked up once; if their scores have gone, Dan marks them won or lost.
- `site/suggested.js` keeps the first acca the app makes for each day, whether or not
  Dan backs it, marks its picks, and shows on History how many landed beside how many
  the prices said would, and how many it takes to break even.
- Picks, prices, stakes and results are on that phone only: clearing Chrome's data
  loses them, unless there's a backup (goals page, Info).

Each bet's card counts the legs that have landed (or are on course, for wins and
unders, which are only safe at full time), says what is still needed, and lists the
legs. Up to 12 legs, each keeps its place from the slip and is ticked (or crossed) as
it settles; in a longer acca the ones that need something come first and landed legs
fold into one line. Matches yet to kick off are grouped by time.
**Add bet** is for bets placed elsewhere: upload a slip (NFL or football, any
bookmaker). The goals report and the NFL slips are linked at the foot of Today.
Live data comes from ESPN's public JSON and LiveScore through the relay
(`relay/README.md`), every 30 seconds while a game is on. If the feeds
can't be reached the page says so and shows when its scores are from.

- It follows the phone's light or dark setting, and can be added to the home
  screen as an app (`tracker.webmanifest`, `icons/`).
- **Alerts:** with the bell turned on, the phone leaves its picks (never its
  stakes) with the relay, which follows them (`relay/follow.js`) and sends an
  alert when a bet is down to its last pick, wins or loses, or a match is
  called off; `site/alerts-sw.js` shows it. The scoring is `site/scores.js` and
  `site/tracker-core.js` in both places. The sheet also has a delivery test.

- **Uploading on the page (since 27 Dec):** Add bet reads screenshots without
  leaving My bets. `site/add-bet.js` is the screens; `site/slip-reader.js` turns
  the reading into tracker legs by the same rules as `bet_slips.py` and
  `tracker_bets.py` (`tests/slip_cases.json`, made by `tests/test_slip_cases.py`,
  holds both to the same answers); `relay/uploads.js` passes the screenshots to
  Claude and keeps the bets. Before a bet can be added, each match is looked up
  on ESPN or LiveScore and each player in the two squads, and anything doubtful
  is a question to tap. The stake and return stay on the phone. To change or
  remove a bet later: tap its stake, then "Fix or remove this bet".
  `pull_uploads.py` copies the bets into the results logs before each report and
  grading run. Setup: `relay/README.md`, "Bet slips". The GitHub upload below
  still works, and is what Add bet offers until the relay is set up.
- **A confirmed bet slip goes on the tracker by itself** (since 15 Nov):
  replying **confirm** on a bet-slip issue also runs `tracker_bets.py`, which
  writes the slip to `bets.json` and republishes the page (no odds credits).
  Each leg's game comes from the game written on the slip, the team backed,
  or the player's roster team. Legs the tracker can't follow (spreads, first
  TD scorer, a game it can't find) are kept and listed "to check yourself". A
  re-confirmed slip replaces its earlier version; bets drop off 10 days
  after their last game. The slip reader also handles moneylines, game
  totals, milestones ("60+ yards" = over 59.5) and any bookmaker.
- **Football (since 16 Nov):** accas placed from the app, or logged on the goals
  page (`/goals/`), are followed automatically. Both pages are on
  the same site, so the tracker reads them from the phone's own storage:
  they never go into the public repo. Over 1.5 legs follow the match goals;
  goal-in-both-halves legs read the half scores from ESPN's match summary.
  ESPN covers the Premier League to the National League and the Scottish
  Premiership and Championship. National League North/South and Scottish
  League One/Two come from LiveScore through a small Cloudflare Worker relay
  (`relay/`, set up once by Dan; LiveScore refuses requests from web pages).
  The relay is live at `pitchside-live.hello-pitchside.workers.dev` (set in
  `LOWER_LEAGUE_RELAY`; "" switches it off). Football settles on 90
  minutes (extra time is taken off using the half scores); a postponed
  match is void. Bets drop off the page 5 days after their date.
- **Football bet builders (since 27 Dec):** player legs (score, assist,
  score or assist, shots, shots on target, fouls committed, fouls won,
  carded), both teams carded, and match corners or cards are followed from
  ESPN's match summary. "Sub On Play On" legs (`sub: true`) carry on with the
  replacement, his figures added to the first player's. "Over 6 corners" needs 7.
  ESPN has these stats for the Premier League to League Two, the top two
  Scottish divisions and the main European leagues; the National League's
  are all zeros, so those legs say "no player stats here". Tackles, passes
  and offsides aren't followed.
- **Football slips (ad-hoc bets, since 16 Nov):** a football slip uploaded on
  a bet-slip issue (BTTS, over/under goals, match result, goal in both
  halves; anything else is shown as "not tracked") goes on the tracker only:
  it is never put in the NFL results log and needs no NFL week. The league
  written on the slip picks the feed (`tracker_bets.FOOTBALL_LEAGUES`); with
  no league the tracker looks across every league it follows. With no match
  date on the slip, the upload date is assumed and the draft says so.
- **Stakes are private (since 18 Nov).** The repo is public, so Dan's stake
  and returns are never written anywhere in it: not in `bets.json`, the
  results log, or the slip reading posted on the issue (the stake x odds vs
  returns check still runs, without naming amounts). The upload form asks
  him to cover them on the screenshot. On My bets he can add a stake per bet
  ("Add stake"), saved in that browser only (`my-stakes-v1`; accas built in the
  app carry theirs in `goals-bets-v1`).
- **Football leg prices:** each confirmed football leg's price goes to
  `football_goals/data/placed_legs.csv` (`price_log.py`; no stakes), so the
  goals report can test prices against its ratings. A re-confirm replaces
  that issue's rows; rows with issue 0 or below are hand-entered seeds.
- Bets are listed in `site/bets.json` (public, like the rest of the page;
  never a stake, return, bet reference, terminal, barcode or placed time):
  moneylines, game totals, player stat over/unders and anytime TDs. Each leg
  names its game as ESPN's `AWAY@HOME` abbreviations (Rams `LAR`,
  Commanders `WSH`); stat names are in `site/tracker-core.js`.
- `site/tracker-core.js` holds the logic (matching players, including
  initials like "J. Williams"; settling legs; a total landing exactly on a
  whole-number line is a push). Tests: `node --test
  nfl_prop_engine/site/tests/tracker-core.test.cjs`.
- Publish a change to `bets.json` with the "Publish site (no new data)"
  workflow: no odds credits.

## Fun slips (milestone_slips.py)

Main-line props are coin flips, so six of them land about 1 time in 64.
Each leg here is instead a **milestone** ("5+ receptions", i.e. over 4.5)
set below the main line so it lands about (1/20)^(1/6) = 61% of the time.

**The chance of a milestone** comes from every prop graded so far: how far
above or below its line each stat finished (actual / line, per stat, small
and big lines apart), shifted so the main line sits where the US books' fair
price puts it. "5+" is compared as "over 4.5", and ties count half each way.
Checked on weeks it wasn't built from (weeks 4-5, before any slip existed):
- legs aimed at 61% hit 63.7% (1,201 legs);
- every eligible leg in the replays: given 61.5% on average, hit 58.7% (419);
- random six-folds of them, given 1 in 19, landed 1 in 15.

So realistically a slip lands about 1 time in 20-25. Rushing-yard
milestones are left out: they hit 53% when given 61%. Completions are left
out too: bet365 offers no completions milestones (18 Oct). Passing yards go
in 25s and receiving yards in 10s, until bet365's real grid is confirmed.

**Left out:** players on the injury report (Questionable or worse), anyone
under 60% of his unit's snaps in his last game (45% for carries), anyone
whose snap share just moved 15+ points against his previous three games
(Ollie Gordon going from backup to starter; it settles after a few games),
quarterbacks' carries, and props with fewer than two books.

**Choosing the six:** closest to 61% first, one leg a game while there are
enough games, at most two per stat, then single legs nudged up or down a
milestone to bring the slip near 1 in 20. Eight spares per window feed the
page's Swap button. Each leg shows its chance, the fair price, the bet365
equivalent (over X.5), and the chances at nearby milestones in case bet365
doesn't offer that one. The slip shows its chance of landing and of getting
5 or 4 of 6.

**Replayed on weeks 4 and 5** (chances estimated without the replayed week,
after two fixes found on these same weeks, so treat it as a sanity check
not proof): 4/6, 3/6, 4/6, 3/6.

**Logged** to `slip_legs` (legs and spares) and graded each Tuesday:
`grade_results.py` prints each slip's legs reached and whether it landed,
and how often legs reached their milestone against the chance they were
given, so the chances can be checked as weeks build up.

**Retired from the weekly run (15 Oct):** the gated accumulator report
(`acca_report.py` gates, value check, Fun/Value modes), the analyst picks
search (never logged a pick; ~$1.40-3 a run), and the wind forecast. Their
code stays in the repo with its tests; the run no longer calls them, so
they cost nothing. Odds are fetched only for the early and late games and
the 7 markets in `config.FETCH_MARKETS`: about 84 credits a run, inside the
free 500 a month.

## Setup

```
pip install -r requirements.txt
cp .env.example .env   # fill in ODDS_API_KEY
```

Get the key from **the-odds-api.com** -- not theoddsapi.com, a similarly
named but different product with no NFL data on its free tier.

## Running it

```
python run_weekly.py --raw          # step 1: matched player+line table only, no projection math
python run_weekly.py --cache        # replay cached odds JSON (see below) instead of live calls
python run_weekly.py                # live run: fetches odds, ranks, prints, logs to SQLite
python run_weekly.py --season 2024 --week 5   # backtest a specific past week
```

Follow the spec's suggested build order: run `--raw` first and eyeball that
the matched player/line/team rows look right before trusting the ranked
output.

`verify_markets.py` is a separate one-time tool -- see "What still needs
live verification" below.

## Grading past weeks (grade_results.py)

```
python grade_results.py            # grade every ungraded logged week, then report
python grade_results.py --regrade  # grade every logged week again from scratch (after a grading fix)
python grade_results.py --report   # skip grading, just report on what's already graded
python grade_results.py --check    # integrity checks only; exit 1 on a problem
```

Since 4 Oct every logged prop also keeps both sides' prices at its line,
the book, and the no-vig chance of the over. The report then shows profit
at those prices (1 unit a bet) for every over, every under and the
engine's own picks: a hit rate only means something if it beats the price
(e.g. under 0.5 sacks hits most weeks but is usually priced around 1.30).
Weeks 1-2 were logged without prices, so they count for hit rate only.

`results_log.py` has logged every ranked prop since the very first real
run, but until this existed nothing ever read `actual_value` back in --
"is this ranking any good" was an unanswered question no matter how many
weeks accumulated. This closes that loop: pulls real final stats the same
way `run_weekly.py` does (same `fetch_all_stats()` / play-by-play fallback,
no separate unverified data path), fills in `actual_value` for every prop
whose game has a final score, and reports hit rate broken down by stat,
confidence tier, and `|edge_score|` bucket -- not just one overall number,
which grading week 1 by hand already proved can be badly misleading on its
own (see "Week 1 grading" below).

**Bets placed** (`settle_bets.py`, since 29 Dec): the same weekly run settles the
bets in the log, by the same figures and the same rule. A leg it can't place stays
open and is tried again the next week.

**Who played** (`participation.py`, since 14 Oct): a prop is settled the
way a bookmaker settles it, using nflverse's weekly snap counts:
- the player took a snap (special teams included) -> graded on what he
  recorded, **0 if he recorded nothing**: the under wins, the over loses;
- he took no snaps (inactive, injured, scratched) -> **void**: `void = 1`,
  no `actual_value`, left out of every hit rate;
- he has no stats and the snap sheet isn't out yet -> left for the next run.

Until 14 Oct a player who didn't play was graded 0, so every injured
player's under counted as a win (Puka Nacua, out in week 2, went down as 0
yards on an 85.5 line). The regrade voided 15 props across weeks 2-5; no
other graded value changed. Each graded row also keeps `snap_pct`, his
share of his unit's snaps.

**One row per prop per week**: each table has a unique key (season, week,
player, stat, and side / analyst where they apply), and a re-run of the
same week replaces its rows. Weeks 1 and 2 had been logged several times
over (764 extra rows), counting those weeks two to five times in every
total; the first connection after this change kept the latest row of each.

**Checks** (`integrity.py`, run as the last step of the Tuesday grading
workflow, after the results are saved): the run goes red on a duplicate
prop, props still ungraded 9+ days after logging, a week with over 5% of
props void (snap matching broken), over 10% of full-time players graded 0
on a volume stat (stats feed losing players), or an empty analyst feed.
The problems are listed in the job summary.

Intended to run on a schedule (see below) the same way the ranking run
does, so the track record builds up automatically week over week.

### Week 1 grading (2026-09-15, real results)

First real backtest, graded against KC's actual 31-10 win over DEN and
NYG's 28-20 win over DAL: 345 logged rows, 46.9% hit rate overall (161
hit / 182 miss). That overall number is noisy in a specific, informative
way, not just "not great":

- **10% of the props were individual-defender "under 0.5 sacks" bets**,
  which structurally hit most of the time regardless of the model (most
  role players record zero sacks in a given game -- low variance inflates
  `edge_score` for these, see `game_context.py`'s note on why defensive
  stats don't get the same adjustment yet).
- **Every single passing_yards and completions prop missed (0% on both)**
  -- real, not a bug (checked the underlying rows directly): all three
  quarterbacks that week (Mahomes, Nix, Dak, Dart) landed on the wrong side
  of their number, in both directions -- the "over" picks missed low, the
  "under" pick missed high. One bad week for a whole stat category, not
  evidence the category is broken.
- **`|edge_score|` buckets are NOT cleanly monotonic** (0.50-1.00 graded
  worse than 0.25-0.50) -- with an n this small and this many dev-test
  re-runs of the same single week mixed into the numbers (see the report's
  own duplicate-run caveat), this is not yet a real signal either way.

Bottom line: one graded week proves nothing statistically, which is the
point of building this now rather than trusting the ranking on vibes --
the real test is whether the hit rate (and the edge-bucket monotonicity)
looks any different after several genuine, independent weekly runs.

## The results page (site/)

Every run also writes `site/data.json` alongside the static `site/index.html`
page, which reads it client-side and renders a ranked, filterable mobile-first
card list (search by player, filter Over/Under, sort by edge/hit-rate/player).
Nothing server-side -- it's a plain static page.

Each prop also carries a "Why this number?" toggle -- `explain.py` turns the
projection engine's actual intermediate numbers (current/prior-season
averages, the blend weighting, the opponent-matchup adjustment, or the
draft-analog pool for rookies) into a plain-English sentence or two. It's
built directly from real values the engine already computed, not inferred
after the fact from the final projection.

**Run health** (since 14 Oct): `data.json` carries a `health` list of
what didn't work in that run, shown as a warning box at the top of the
page and in the run's GitHub job summary: snap counts that didn't load
(so part-timers couldn't be left out), slips that failed to build or came
up short of six legs, or fewer than 90 Odds API credits left (about one
Sunday run). A clean run shows nothing.

**Deployment**: `.github/workflows/nfl-prop-rankings.yml` uploads `site/` as
a GitHub Pages artifact after every run (scheduled or manual) and deploys it.
One-time setup required: in the repo's Settings -> Pages, set **Source** to
**GitHub Actions** (there's no API for this, it's a manual toggle). After
that, every run automatically republishes the page -- no separate step, no
extra credits, it's just the last stage of the same workflow.

The `site/data.json` committed to git is a real-data sample from an actual
run, kept as a local dev fixture / fallback so the page shows something if
opened before CI has run -- it is NOT kept in sync with the live deployed
page (the workflow generates a fresh one per run but only uploads it to
Pages, it doesn't commit it back to the branch). Don't be surprised if they
differ.

## What was verified against real data during development

This environment's network egress couldn't reach the-odds-api.com at all
(confirmed directly -- both `requests` and a browser-fetch tool were
blocked), but nflverse's own data releases on GitHub were reachable, so
everything below was checked against the actual data rather than assumed:

- **`nfl_data_py.import_weekly_data()` does NOT include defensive stats.**
  The spec's premise -- that nflverse bundles offense/defense/kicking into
  one file -- turned out to be false for the installed package (0.3.3):
  inspecting its source shows it reads a single
  `player_stats_{year}.parquet` asset, and pulling it confirmed the columns
  are offense-only (`passing_yards`, `receiving_yards`, etc; no
  `def_tackles` or similar even for rows where `position` is `CB`/`DE`/etc).
  Defense and kicking are published as **separate assets in the same
  release** (`player_stats_def_{year}.parquet`,
  `player_stats_kicking_{year}.parquet`). `fetch_stats.py` pulls the defense
  one directly with `pandas.read_parquet()` since `nfl_data_py` doesn't
  expose it. Confirmed real columns: `def_tackles`, `def_tackles_solo`,
  `def_sacks`, `def_interceptions`, `def_pass_defended`, `def_tds`, etc.
- **The defense stats file has no `opponent_team` column** (unlike the
  offense file, which does). `opponent_stats.py`'s `add_opponent_column()`
  joins defensive player-weeks to the schedule to recover who they played,
  which is needed before "opponent allowed" rates can be computed for
  defensive props the same way they're computed for offensive ones.
- **`nfl_data_py.import_schedules()` failed in this sandbox** (403 from
  `habitatring.com`, likely this environment's network policy rather than a
  real-world problem) but the same data is published as a GitHub release
  asset (`schedules/games.parquet`) with an identical schema
  (`spread_line`, `total_line`, `roof`, etc, confirmed by downloading it).
  `fetch_schedule.py` tries `import_schedules()` first and falls back to
  that asset automatically if it fails, so this is resilient either way.
- **`import_draft_picks()`** confirmed to carry `round`/`pick`/`position`/
  `college`/`age` plus career box-score totals (not college stats) -- no
  more than the spec assumed, joined to weekly data via `gsis_id` ==
  `player_id`.
- **nflverse's pre-aggregated `player_stats` release can lag real time by
  more than a full season.** Found this the hard way running against an
  actual live week: `player_stats_2025.parquet` and `player_stats_2026.parquet`
  (and their `_def` counterparts, and even the combined all-seasons
  `player_stats.parquet`) all 404 or stop at 2024, despite the live
  schedule and odds feeds already showing played 2026 games. The
  underlying raw `play_by_play_{season}.parquet` release did NOT have this
  gap -- confirmed current through the actual live week. `derive_stats_from_pbp.py`
  recomputes the same per-player weekly offense/defense totals directly
  from play-by-play (passing/rushing/receiving yards and TDs, completions,
  sacks including correctly-credited half-sacks, combined tackles,
  interceptions) as an automatic fallback whenever the pre-built file
  isn't available for a season yet. `fetch_offense_weekly()` /
  `fetch_defense_weekly()` try the pre-built file per season first and only
  fall back per season, so a gap in one season doesn't affect another.
  Sanity-checked against real 2026 week-1 data: sack totals correctly
  split into 1.5/2.0 credits for shared sacks, and passing/receiving lines
  matched real, plausible box scores.
- **Formula bug found via that same real run:** `project_veteran()`'s
  `last5_avg` fell back to `current_season_avg` (always 0 with no real
  games behind it) whenever a player had zero games in the current season
  -- true for literally every player before their first game of a new
  season. That silently cut the blended baseline roughly in half (a real
  veteran QB with a full healthy prior season projected at ~half his real
  average). Fixed to fall back to `blended_season_avg` instead, which
  already properly incorporates the prior season. Covered by
  `test_project_veteran_zero_current_games_uses_prior_season_not_zero`.
- **Second formula bug, found from a real user report and confirmed
  against real data**: `last5_avg` was the RAW, unshrunk average of
  whatever current-season games existed, then blended 50/50 into
  `baseline` alongside `blended_season_avg` -- which already properly
  shrinks a thin current-season sample toward the prior season. The result:
  a small-sample outlier counted TWICE, once correctly diluted inside
  `blended_season_avg`, once at full raw weight as "recent form". Real
  example that surfaced it: Drake Maye threw 0.47 INT/game across all 17
  games last season, then 3 INTs in his one game so far this season --
  confirmed directly against his real logged numbers, this formula
  projected ~2.0 INTs, nearly double a properly regressed estimate. Fixed
  by shrinking `last5_avg` the same way `blended_season_avg` already is
  (same `k`, keyed on the number of games actually in the last-5 window)
  -- with 5 or fewer current-season games, "recent form" and "season
  average" are the same games and now correctly collapse to the same
  shrunk number instead of double-counting; the two only diverge once a
  player has genuinely played more than 5 games, which is exactly when a
  real hot/cold streak should be able to move the projection. Covered by
  `test_project_veteran_one_bad_game_does_not_double_count_against_a_real_history`
  and `test_project_veteran_recent_form_can_still_diverge_past_five_games`.
- **The Odds API's `/events` list call and its credit formula**
  (`markets_requested x regions_requested`) were confirmed via its public
  docs through search (the domain itself was unreachable directly).
- The core `projection_engine.py` formula (shrinkage blend, opponent
  adjustment, rookie draft-analog path) was run end-to-end against real
  2024 nflverse data as a sanity check, not just unit tests -- e.g. the
  opponent-allowed-sacks table correctly surfaced Chicago as the
  league's most sacks-allowed team for that season, which matches what
  actually happened (a widely-known bad offensive line year), not because
  that number was hand-picked.

## Market keys: now live-verified (as of 2026-09-13)

`verify_markets.py` was run for real (via the `verify-odds-markets.yml`
GitHub Actions workflow, since this sandbox can't reach the-odds-api.com
directly) against 3 games kicking off later that same day -- as strong a
test as possible, not a "too early, no props posted yet" false negative:

| Market key | Result |
|---|---|
| `player_pass_yds`, `player_pass_tds`, `player_pass_completions`, `player_pass_interceptions`, `player_rush_yds`, `player_rush_attempts`, `player_reception_yds`, `player_receptions` | **Confirmed working** -- real data on all 8 |
| `player_tackles_assists` (combined tackles) | **Confirmed working** |
| `player_sacks` | **Confirmed working** |
| `player_defensive_interceptions` | **Confirmed NOT offered** by any book on any of the 3 games checked -- removed from `config.py`. Apparently no book on this API offers a "will this defender record an interception" prop. |

10 of 11 configured markets are real and working. The one dropped market
was already the least-confident guess when this was built. Re-run
`verify_markets.py` occasionally if you want to check whether a defensive
-interceptions-style market appears later, or whenever adding a new market
key to `config.py`.

Still worth knowing:
- **The response shape `fetch_odds.parse_event_odds()` expects**
  (`bookmakers[].markets[].outcomes[].description` as the player name,
  `.point` as the line) matches the standard v4 player-props shape and is
  implicitly confirmed by `verify_markets.py` succeeding against real
  responses, but `run_weekly.py`'s full pipeline (matching, projecting,
  ranking real odds end to end) still hasn't been run against live data.
- Passes defended is still commented out in `config.py` (not checked --
  uncommon enough on this API that it likely isn't worth a market-key
  guess without evidence).

## Injury status and receiving usage (fetch_injuries.py, fetch_receiving_usage)

Two more facets from the same review, both CONFIRMED against real 2026
data before being wired in:

- **Injury status** (`fetch_injuries.py`): `nfl_data_py.import_injuries()`
  returns one row per (player, week) -- already the week's final report,
  not a per-practice-day log needing deduplication (checked directly: 0 of
  182 week 1 players had more than one row). Real `report_status` values:
  `Out`, `Doubtful`, `Questionable`, or not on the report at all. A player
  listed **Out is excluded from the ranked output entirely** -- a prop for
  someone who isn't playing isn't a real recommendation, same reasoning as
  never showing a rookie projection with zero basis behind it.
  `Doubtful`/`Questionable` stay in, tagged with a visible badge and a
  caution line in the "why" explanation, so it's visible rather than
  silently baked into the number. Real example from week 1: Malik Nabers
  (NYG) was listed Questionable (knee) -- confirmed directly against the
  real injury report, not a hypothetical.
- **Receiving usage** (`fetch_stats.fetch_receiving_usage`): Next Gen
  Stats' `targets` and target-share data, added as **context only** --
  shown in the "why" explanation for receiving props (e.g. "Averaging 5.0
  targets/game this season"), NOT folded into the projection number
  itself. Usage-based projection is a real, separate piece of work that
  needs backtesting before it's trusted the way the existing formula is;
  this is the deliberately smaller, lower-risk first step.
  **Found and fixed a real data gotcha while verifying this**: NGS
  receiving data includes a `week=0` row per player alongside the real
  per-week rows -- a season-to-date aggregate, not an actual game. Left
  in, it would have silently double-counted into any per-player average
  (confirmed directly: week 0 and week 1 had identical row counts and, in
  week 1, identical target totals). Filtered out in
  `fetch_receiving_usage` before it reaches anything that averages by
  player.

Deliberately NOT built in this pass, with reasons:
- **Snap counts** -- verified real and populated
  (`nfl_data_py.import_snap_counts()`), but keyed by `pfr_player_id`
  rather than this engine's `gsis_id`, needing a crosswalk
  (`nfl_data_py.import_ids()`, also verified real -- 7,818 players have
  both IDs). Mostly duplicates what NGS targets already covers for
  receiving; lower priority until there's a concrete use (e.g. RB/QB
  usage, which NGS receiving doesn't cover) worth the join.
- **Red-zone / situational usage** -- derivable from the play-by-play file
  already in use (same way `derive_stats_from_pbp.py` works), but folding
  it into TD-likelihood props specifically doesn't have anywhere to land
  yet: `config.py`'s `OFFENSE_MARKETS` only tracks `passing_tds`, not
  `rushing_tds`/`receiving_tds` as markets at all. Wiring red-zone context
  in without a market to attach it to would be building ahead of what's
  actually rankable.
- **Weather** -- genuinely needs a new external data source (the schedule
  only has `roof`, dome vs. outdoor, not wind or temperature); an actual
  new integration rather than another nflverse pull. Deliberately skipped:
  only matters for outdoor games and mainly affects passing volume via
  wind, not worth a new account/API key relative to what's already
  shipped. Revisit if it turns out to matter after a few weeks of grading.

## Price-aware ranking (pricing.py)

Another gap from the same "what does the model actually know" review: the
odds API response was already carrying each outcome's American odds price
(`fetch_odds.py`'s `parse_event_odds()` was parsing it into every row all
along) -- `run_weekly.py` just discarded it, keeping only the line. That
meant `edge_pct`/`edge_score` measured distance from the number, never
whether the price on that side was any good. A prop could clear its line
by a mile and still be priced so that it isn't a good bet.

`pricing.py` adds:
- **`market_prob`**: the no-vig implied probability from BOTH sides'
  prices (the standard de-vig method: normalize each side's raw implied
  probability so they sum to exactly 100%, removing the book's edge).
- **`model_prob`**: this engine's own estimate, treating `edge_score` (how
  many standard deviations the projection clears the line by) as a z-score
  and taking its normal CDF. This is a real simplification -- actual stat
  distributions, especially low-count ones like sacks or interceptions,
  aren't perfectly normal -- and is exactly the kind of thing
  `grade_results.py` should eventually be used to check, the same way
  `SHRINKAGE_K` and the game-context weights are flagged as unvalidated
  starting points.
- **`value_pct`**: `model_prob - market_prob`, in percentage points. This
  is the number that actually answers "is this worth betting" -- and is
  now what `rank()` sorts by, falling back to `edge_score` only when a
  prop has no price data (e.g. old backtest rows from before this
  existed).

One side's price alone (`fetch_odds.py`'s old behavior, keeping only the
Over row) can't be de-vigged -- `pivot_over_under()` was added so both
sides' prices survive into one row per prop instead of the Under row being
thrown away immediately after parsing.

## Game-context adjustment (spread/total)

The projection engine used to know nothing about the specific game a player
was playing in -- only their own history and the opponent's season-long
tendency. `game_context.py` fixes the clearest gap that exposed: found by
grading real week 1 output against actual results (KC beat DEN 31-10;
J.K. Dobbins was projected for 76.8 rushing yards and actually got 36,
because Denver abandoned the run in a blowout -- a game-script effect the
engine had no way to see coming).

`fetch_schedule.py` was already pulling `spread_line` and `total_line` from
the schedule for every run -- confirmed by grep that nothing downstream
ever read them. That data is not new; it just wasn't wired to anything.

- **Sign convention CONFIRMED against real results**, not assumed:
  `spread_line` is from the home team's perspective, and *positive* means
  the home team is favored (the opposite of the common bettor-facing "-3"
  convention). Checked by correlating `spread_line` against actual
  home-team scoring margin across all 16 real games in 2026 week 1:
  +0.34, positive as expected. Getting this backwards would have silently
  flipped every adjustment below.
- **Two separate effects, not one**, because rushing and passing/receiving
  volume move in *opposite* directions off the same spread (a favorite
  protecting a lead runs more and throws less; a trailing underdog does the
  reverse):
  - `environment_factor`: this team's implied point total (half the game
    total, shifted by half their own spread) relative to the league-average
    team total for that week's real slate. Applied to both rush and pass
    stats -- a team implied for more points generally does more of
    everything.
  - `script_tilt`: -1..+1 from the team's own spread, clipped at 10 points.
    Boosts rushing volume and suppresses passing/receiving volume for
    favorites; the reverse for underdogs.
  - Both are capped-weight heuristics (`GAME_ENV_WEIGHT=0.2`,
    `GAME_SCRIPT_WEIGHT=0.15` in `config.py`), same unvalidated-starting-point
    status as `SHRINKAGE_K` -- real weights once there's enough graded data
    to tune against.
  - **Defensive stats are deliberately untouched for now.** A defender's
    tackle/sack opportunities scale with the *opponent's* plays run, not
    this team's own implied total -- a different, more complex relationship
    this first pass doesn't attempt to guess at.
- **Honest limit, checked against the Dobbins case that motivated this**:
  re-running the real numbers, this adjustment would have pulled his
  76.8-yard projection down to about 72.3 -- directionally right, nowhere
  near enough to flip the pick, because Denver was only a 2.5-point
  underdog on paper. The market itself didn't see that blowout coming
  either. This adjustment uses the same signal the market had, which is a
  real improvement over using none of it -- but it was never going to
  predict a blowout the spread itself didn't predict.

## Week 4 upgrade: accumulator engine (docs/week4-upgrade-spec.md)

A second, separate spec on top of the ranking engine above -- written
after both Week 3 accumulators lost. Full spec saved at
`docs/week4-upgrade-spec.md`; summary here.

**What it adds:** overs-only filtering (`accumulator.filter_by_side`,
enforced inside the accumulator builder itself, not just a config value
sitting unused -- an actual gap found while building the Week 3 replay
test), a manual bet365 CSV import (`fetch_bet365.py`, scraping bet365 is
out of scope per their ToS) compared against the US market's de-vigged
consensus (`pricing.py`'s decimal-odds helpers), seven leg-quality gates
(`leg_gates.py`: Line, Price, Movement, Form, Outlier, Matchup, Game
script, Injury, Sources), a no-padding accumulator builder
(`accumulator.py`), a separate `prop_bets` results log with settlement and
closing-line-value tracking (`prop_bets_log.py`), and an analyst sweep
(`analyst_sweep.py`) that calls the Claude API with web search once per
game to check what independent analysts are saying before a leg is trusted.

**The Week 3 replay is the spec's own acceptance test** (`tests/test_week3_replay.py`):
fixture data from the real numbers named in the spec confirms Maye Over
222.5, Garrett Wilson Over 76.5, and Pollard Over 61.5 all fail the line
gate (bet365's line had drifted too far from the US consensus on all
three), and that two deliberately-planted under legs (matching the "under
legs that depended on game script" failure named in the spec's own
postmortem) get excluded by the overs-only filter even when their own
gates look clean.

**Injury gate is deliberately stricter here than the main ranking page**:
any report status (not just Out) fails an accumulator leg, since a
real-money multi-leg bet has less tolerance for risk than a general
"worth looking at" ranked list.

**Deliberately incomplete, disclosed rather than hidden:**
- **Role and teammate-injury gates** are real comparison logic running on
  placeholder data -- real snap/route-share numbers need the
  `pfr_player_id` crosswalk work already deferred (see the injury/usage
  section above). Both currently pass through neutrally.
- **The CLI** the spec describes (`python -m nfl_prop_engine snapshot|
  import-bet365|analysts|report|record|settle|review`) isn't built as such.
  `report` and `analysts` run inside the weekly run (see "The accumulator
  report" below), and `record` is covered by bet-slip issues. `snapshot`,
  `settle` and `review` are still to do.
- **The five snapshot times** (opener/midweek/friday/sunday/close) aren't
  wired into a GitHub Actions cron yet. Close is the hard one: it needs to
  fire 30 minutes before EACH game's own kickoff, and NFL games kick off
  at several different times across a week -- the planned approach is a
  few fixed crons tuned to the common kickoff windows (1pm/4pm/8pm ET, Mon
  night) rather than exact per-game precision.
- **The analyst-scorecard** (each analyst's hit rate and line CLV once
  they have 5+ logged picks) needs the settlement/CLV data in `prop_bets`
  to actually accumulate over real weeks first -- the aggregation logic in
  `analyst_sweep.py` covers per-week independence/contested/crowding, not
  yet the historical per-analyst tracking the weekly review is meant to show.
- **The Odds API returning bet365 NFL player props at all** is unconfirmed
  -- their own docs suggest player-prop markets are "mainly limited to US
  sports" bookmakers, and the account was out of credits when this was
  built so it couldn't be tested live either way. The manual CSV import is
  built as the primary path, not a fallback, so this doesn't block anything.
- **The Claude API key powering the analyst sweep is a separate
  Anthropic account/billing** from whatever built this code -- its own
  `ANTHROPIC_API_KEY` repo secret, Sonnet 5, a $15/month spend cap set in
  `config.ANALYST_SWEEP`.

## The accumulator report (retired from the page on 15 Oct)

Kept for the record: this was the page's slip builder from 1 to 14 Oct. See
"Fun slips" above for what replaced it and why.

Every weekly run (`run_weekly.py`) now ends with `acca_report.py`. It uses
data the run has already fetched, so it costs no extra Odds API credits.

**Overs and unders since 6 Oct (Dan's call: mixed slips).** Both sides of
every prop are evaluated; a slip leg is whichever side passes the gates
with the better edge, and the one-leg-per-player rule means a slip never
holds both. Graded weeks 1, 2 and 4 had unders hitting 55-59% against
overs' 41-45%, but nothing yet shows that beats the prices (unders are
often priced shorter); the price logging from 11 Oct is the test.
`SIDES = ["over"]` in config goes back to overs only. An under mirrors
every check: its target is bet365's line at or ABOVE consensus - 2
(yards) / - 0 (counts); Model needs the projection below that; Form needs
most recent games under it; Outlier drops the single worst game instead of
the best; Matchup wants a defence at or better than average; Game script
passes exactly when the over's would fail; Odds uses the under's own fair
chance. Every prop is logged on both sides, each graded on its own side.

**Added 7 Oct, from a review of mature prop models:**
- **Value check on the page.** Enter bet365's line and price on a leg and
  the page works out the US market's fair chance at bet365's own line (the
  fair chance at the consensus line, moved along a normal curve with the
  player's game-to-game spread), then the expected value. OK to bet within
  2% of fair (`ACCEPT_EDGE`), "Value" from +2% (`VALUE_EDGE`); it replaces
  the fixed 4/5 floor, and the slip total is judged the same way. Prices
  are shown on bet365's own fraction ladder, and a required price is never
  rounded down.
- **Sanity gate.** Fails a leg when the model's chance for its side differs
  from the market's fair chance by more than 30 points
  (`MAX_MODEL_MARKET_GAP`, the cut a public model uses). In week 4 the
  over legs it would have caught hit 33% (15 legs); Ryan Miller was one.
  Never a filler or spare.
- **Weather gate.** Wind from the free Open-Meteo forecast (`weather.py`,
  strongest hour from kickoff, outdoor stadiums only): 15 mph or more
  (`WIND_FADE_MPH`) fails passing and receiving overs and backs their
  unders. No forecast never fails a leg. Each game gets 3 tries; after two
  games fail outright the service is taken as down. On 11 Oct every
  forecast timed out or returned 503, so the gate checked nothing that week
  -- a run like that now says so on the page (see "Run health" below).

For each leg (described for an over; an under mirrors it):
1. **US consensus.** The median line across US books, from every book's own
   line before the ranking collapses them to one. Fair probability is each
   book's over/under pair de-vigged, then averaged. Fewer than 2 books fails
   the **Market** gate (a thin market, so no target can be set).
2. **The target.** No feed carries UK bet365 NFL props, so the line and
   price gates become instructions on the page: bet only if bet365's line is
   at or below consensus + 2 (yards) or + 0 (counts), at 4/5 (1.80) or bigger.
3. **Gates, judged at that worst acceptable line:** Odds, Model (projection
   above it; an addition to the spec, so the page never suggests an over the
   engine projects under), Form, Outlier, Matchup, Game script, Injury.
   Teammates ruled out are a flag, not a failure. **Odds** (added 1 Oct)
   fails an over the US books rate too likely for bet365 to offer 4/5 on
   (`MAX_US_FAIR_PROB`: over 58% fair for yards, 56% for counts), e.g. over
   0.5 pass TDs at -224. Without it those legs topped the slip and then
   failed the bet365 price check every time.
4. **Accumulator builder, one per Sunday window** (`ACCA_WINDOWS`):
   - **Early** is the 1pm ET kickoffs and **late** is the 4:05/4:25pm ET
     kickoffs. The page shows UK times, converted from the real date, since
     UK and US clocks change a week apart.
   - Games outside both windows (London mornings, Thursday, Sunday and
     Monday nights) are ranked and logged but never used for an acca.
   - Each window takes up to 6 legs that passed every gate, max 2 per game,
     2 per stat (since 4 Oct, after a late slip with three interception
     overs) and 1 per player (two overs on one player mostly win or lose
     together).
   - Legs are picked by standardised edge: how far the projection clears the
     max line, in that player's usual game-to-game spread for the stat (the
     same measure the rankings use). Dividing by the line instead let every
     0.5 line outrank every yardage leg.
   - **Fillers (Dan's call, 1 Oct, against the spec's never-pad rule):** if
     fewer than 6 pass, the acca is topped up with legs that failed exactly
     one gate, best projection margin first. Fillers are marked on the page
     with the gate they failed, and logged as `filler` so grading can show
     whether they drag results down. Legs that failed Market (no target to
     give) or Odds (bet365 won't pay 4/5) are never fillers or spares.
   - `FILL_WITH_NEAR_MISSES = False` restores the never-pad rule.
   - The page shows fair combined odds; bet365's acca price must beat them
     to be value.
5. **Analyst picks, from one search over the whole slate** (`analyst_picks.py`,
   `ANALYST_PICKS`, since 4 Oct). The per-game sweep it replaced
   (`ANALYST_SWEEP["enabled"] = False`) cost ~$0.84 a game, covered 3
   games, and found no backers for any slip leg on its first live Sunday.
   Now one Claude web search (at most `max_searches`, about $1-2 a run)
   collects the outlets' published prop picks for the early and late games.
   Each pick is matched to a player, game and engine market; picks on other
   markets (anytime TD, combos), with no line, or that can't be matched are
   counted and skipped.
   - The search is streamed with room for 64,000 output tokens. On 11 Oct it
     ran out at 16,000 while still reading articles and returned no list
     ($1.42, 0 picks). If a search ends without a list it is asked once for
     the picks it has already found; if that fails too, the page and the
     Tuesday checks say the search failed rather than "0 picks".
   - Every leg in the windows gets its analyst backing from these picks at
     no extra cost. An analyst's line counts as the same bet within 5% of a
     yardage line (min 2.5 yards) or 1 on counts of 2+; lines under 2 must
     match exactly.
   - The page has its own **What analysts are tipping** panel: picks on
     your slips first (agreeing or against, with the slip's line), then
     every pick by game, each tagged with whether the engine agrees.
   - Picks are logged to `analyst_picks` and graded on Tuesday at the
     analyst's own line and side; `grade_results.py` reports hit rates for
     overs, unders, engine agreeing/disagreeing and each outlet with 5+
     picks. They're never used to pick legs.

**Analysts are a signal, not a gate (since 1 Oct).** The spec required 2+
independent analysts per leg. That's now off (`ANALYST_SWEEP["sources_gate"]
= False`):
- Searches miss under-covered props, so "found nothing" was being treated as
  "against".
- Analysts mostly cover the most efficiently priced lines.
- Nothing yet shows that analyst-backed legs win more.

Every evaluated leg goes to the `acca_legs` table with its gate result and
analyst counts. The Tuesday grading run fills in actual stats. The
accumulator section of `grade_results.py`'s report then compares hit rates
for passed vs failed legs, and for 2+ / 1 / 0 analysts, judged at the max
acceptable bet365 line. If backed legs clearly hit more over 4–6 weeks, set
`sources_gate` back to True.

**On the page, each window is a bet slip with a bet365 checklist:**
- Each row shows a leg and its target (`≤ 50.5 at 4/5+`). Tap it and type
  bet365's line and price ("5/6", "evens" or "1.83") to get "OK to bet" or
  the reason not to.
- When a leg fails, the page offers the next-best spare. Spares are the
  report's unused passing legs first, then one-gate failures, and the page
  keeps to 2 legs per game, 2 per stat and 1 per player. A swap can be undone.
- Once every leg is checked, the entered prices are compared with fair odds.
- Entries and swaps are kept in the browser's localStorage, so they stay on
  that phone and nowhere else.
- "Why these legs" shows each leg's last-6-games chart against its max line,
  plus its gates and analysts.

The page also lists near misses (one failed gate) and every excluded over
with its reasons. It records the analyst sweep's estimated cost (also in the
Actions log) and whether bet365 showed up in the odds feed. If the report
crashes, the page says so and the rankings below still publish.

Expect "no bet" or a single some weeks. Every remaining gate still has to
pass, and on a real one-game test only 1 of 7 overs did.

Fixed while wiring this in:
- **Analyst picks could never match a leg.** Articles say "Receiving Yards"
  and "Over", while legs use `player_reception_yds` and `over`. Both are now
  normalized (`analyst_sweep.normalize_market` / `normalize_side`).
- **One syndicated article could count as several sources.** Unnamed-analyst
  picks now dedupe by outlet, then by URL.
- **A paused web-search turn (`stop_reason="pause_turn"`) read as "no
  picks".** It's now resumed.
- **Matchup failed on rounding noise.** A real NE run defence at 0.9998x
  failed as "better than average" while showing 1.00x. The gate now decides
  on the same 2-decimal figure it displays.

Cost: the sweep's real per-game cost is logged on each run (`Analyst sweep:
... estimated_cost_usd`). The $15/month cap in config is only a note: set the
actual limit on console.anthropic.com.

## Logging placed bets (bet-slip issues)

This replaces the spec's `record` command, because the bets actually placed
often differ from what the report recommended.

1. On GitHub, open a new issue with the **Bet slip** template, or any issue
   titled "Bet slip…". Attach a screenshot of the placed bet (bet365 → My
   Bets, or any bookmaker) or a photo of a paper slip. Several images are
   fine, and you can add them in a comment instead of the issue itself.
   Crop out the bet reference and barcode: the issue is public.
2. `.github/workflows/bet-slip.yml` reads the screenshots with the Claude API
   and comments with what it found: each bet's type, stake, odds and
   returns, plus each leg. It also lists anything that looks misread. Leg odds
   that don't multiply to the slip's total, or a stake × odds that doesn't
   match the returns, are the main misread signals.
3. Reply **confirm** to log it, **cancel** to discard it, or describe what's
   wrong in plain words (`leg 2 line is 64.5`, `week is 5`) and it reads the
   slip again. Nothing is logged until you confirm. Confirming again after a
   correction replaces what was logged, so a bet is never counted twice.
   Once a bet is settled, it can't be changed. GitHub can drop a reply's run
   when several arrive at once. If a reply gets no answer within a few
   minutes, send it again.

Logged bets go to `bet_slips` (one row per bet: stake, total odds, returns)
and `prop_bets` (one row per leg), both in `results_log.sqlite3`.

**The repo is public.** Only the repo owner's own issues and comments are
acted on; anyone else's are ignored, including images and anything that looks
like a draft. The screenshots and the logged bets are publicly visible,
though, so crop out balance, name and bet reference before attaching.

Not built yet:
- **Consensus line and fair probability at bet time** stay empty until the
  odds snapshots run (the Odds API account resets on 1 Oct). They're kept as
  columns so they can be backfilled from the midweek snapshot.
- **Settling whole bets.** Leg-level settlement exists (`settle_week`).
  Deciding each bet's result and returns from its legs (voids, bet builders)
  is part of the `settle` step.
- **Showing logged bets on the results page.** The page is published only by
  the rankings workflow. The committed `site/data.json` is stale, so this
  workflow deliberately doesn't republish the site.

## Design choices worth knowing about (not explicit in the spec)

- **Non-rookie players with a genuinely thin combined sample** (e.g. a
  2nd-year player with 1 prior-season game and 1 current-season game -- 2
  combined, below the 3-game bar, but not a true rookie either) still get
  the veteran-formula math run, just tagged `method="thin_sample"` /
  `confidence="low"` rather than diverted to the rookie-analog path, which
  the spec only defines for players with literally zero prior-season data.
- **Undrafted rookies** (no draft slot at all) fall back to using every
  rookie at the position as the analog pool, since "similar draft slot" is
  undefined without a slot. Tagged the same low-confidence way.
- **`season_std` when a player has <2 games in both seasons combined**
  (division-by-zero territory for the edge score) falls back to the
  league-wide median stdev for that stat, computed once per run
  (`league_fallback_std()`), rather than reporting a fake zero-width band.
- **Multiple books quoting different lines for the same prop**: consolidated
  by preferring a single fixed book (DraftKings) when it has a line,
  falling back to the median across books otherwise. Not specified by the
  spec -- revisit if book selection turns out to affect accuracy.
- **Hit rate** excludes exact pushes (games where the actual value equals
  the line) from both the numerator and denominator, matching how a real
  sportsbook push works, rather than counting a push as a loss.

## Files

| File | Step |
|---|---|
| `config.py` | shared constants; read this first -- it documents what's verified vs. guessed |
| `fetch_schedule.py` | step 1 |
| `fetch_odds.py`, `verify_markets.py` | step 2 |
| `fetch_stats.py` | step 3; also NGS receiving usage (targets/target share) |
| `fetch_injuries.py` | weekly injury report -- excludes OUT players, flags Questionable/Doubtful |
| `match_players.py`, `name_overrides.json` | step 4 |
| `opponent_stats.py`, `projection_engine.py`, `game_context.py` | step 5 |
| `explain.py` | turns a Projection's real intermediate numbers into the "Why this number?" text |
| `pricing.py` | American-odds price -> no-vig/model probability -> value_pct, used by step 6's ranking |
| `rank_props.py` | step 6 |
| `output.py` | step 7 |
| `results_log.py` | durable weekly logging (SQLite) for later grading |
| `grade_results.py` | fills in real outcomes and reports hit rate -- the "later" `results_log.py` was built for |
| `participation.py` | who took the field each week (nflverse snap counts): played and 0, or void |
| `integrity.py` | results-log checks that turn the Tuesday grading run red on a problem |
| `milestone_slips.py` | the fun slips: milestone chances, the two six-folds, spares, logging |
| `run_weekly.py` | orchestrator / CLI entrypoint |
| `tests/` | unit tests for the pure-logic pieces (projection math, matching, ranking) |
| `docs/week4-upgrade-spec.md` | the accumulator-engine spec below, saved in full |
| `fetch_bet365.py` | manual bet365 CSV import + fractional odds parsing |
| `leg_gates.py` | the 8 leg-quality gates (Line/Price/Movement/Form/Outlier/Matchup/Game script/Injury/Sources) |
| `accumulator.py` | no-padding accumulator builder, overs-only enforcement |
| `prop_bets_log.py` | separate `prop_bets` log: settlement, void handling, closing line value |
| `analyst_sweep.py` | Claude API + web search call, pick parsing and matching; its per-game sweep is off since 4 Oct |
| `analyst_picks.py` | One web search over the Sunday slate: analyst picks matched to players and games, the page panel, logged and graded |
| `acca_report.py` | the weekly accumulator report: US consensus, bet365 targets, gates, analyst sweep, builder |
| `bet_slips.py` | reads bet-slip screenshots (Claude API), checks them, renders the draft for confirmation |
| `bet_slip_bot.py` | GitHub side of bet-slip issues, run by `.github/workflows/bet-slip.yml` |

## Scheduling

`.github/workflows/nfl-prop-rankings.yml` runs this every Sunday at 03:17
UTC via GitHub Actions, early because GitHub usually starts it 4 to 8 hours late (add `ODDS_API_KEY` as a repo secret). Games that have
already kicked off when it runs are left out, and the page says which. Since each
workflow run starts from a fresh checkout, the SQLite results log has no
durability of its own across runs -- the workflow's last step commits
`results_log.sqlite3` back to the branch after each run so the grading data
actually accumulates. If you'd rather run this locally, set up a cron job
(Mac/Linux) or Task Scheduler (Windows) to run `run_weekly.py` Sunday
morning before kickoff instead.

`.github/workflows/grade-results.yml` runs `grade_results.py` every
Tuesday at 12:00 UTC -- after Monday Night Football, so the whole week's
slate has a final score by the time it runs -- and commits the newly
graded `results_log.sqlite3` back the same way. Games it can't grade yet
(mid-week internationally-scheduled games, or a week that hasn't finished)
just stay ungraded until the following Tuesday; nothing needs to be
re-triggered by hand for that.

## Known limitations (carried into the printed output, not hidden)

- Opponent-allowed stats are grouped by broad position (WR/TE pooled into
  one group), not fine-grained matchup data (slot vs. outside, man vs.
  zone) -- same ceiling a manual version of this analysis would have.
- Name matching will have gaps at launch; expect to spend the first couple
  weeks building out `name_overrides.json` by hand.
- Rookie projections rest on a historical-analogue prior, not the player's
  own data -- always shown as `confidence="low"`.
- Tackle props may show a systematic offset if nflverse's tackle count
  disagrees with whatever source the sportsbook used to set the line -- a
  known industry data-quality issue, not a bug to chase down here.
- This is a heuristic blend, not a backtested statistical model. Grade it
  against `results_log.sqlite3` before trusting it with real money.
