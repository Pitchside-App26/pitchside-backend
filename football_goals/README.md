# Football Goals Report

A weekly report for Saturday's league fixtures in 11 English and Scottish
leagues. It covers two markets:

- **Over 1.5 goals**: the match has 2 or more goals.
- **Goal in both halves (GIBH)**: at least one goal before half-time and at least one after.

Every percentage is calculated from this season's league results, match by
match. Nothing is copied from stats websites.

---

## Where to find the report

**Open this on your phone:** https://pitchside-app26.github.io/pitchside-backend/goals/

Bookmark it or add it to your home screen, then always open it the same way.
On an iPhone, the home-screen icon, Safari, and links opened inside other apps
each keep their own separate copy of your logged bets.

It updates by itself every Friday at about 6pm UK time. The same site still has
the NFL page at its main address.

**The accumulators lock once they're published** (from the day before the
games). Later runs, such as a delayed Friday schedule or a tap of ↻ Update now,
refresh the stats but keep the same legs and reserves in the same order, so the
list never changes under a bet you've placed. If a locked leg is postponed or
gets flagged by a data check, the card says so; swap in a reserve. To choose
afresh (only before you've bet), run the report workflow on GitHub with the
**repick** box ticked.

The page works like an app. The bar along the bottom has four sections:
- **Over 1.5** and **GIBH:** that market's suggested accumulator first, then every fixture as a one-line row. Tap a
  row for its detail, or use the **75%+ only** (62%+ on GIBH) and **league** filters.
- **Results:** last weekend fixture by fixture, plus the running track record.
- **Info:** postponements, data sources and checks, how the numbers work, the CSV, running the report for another
  date, and the one-tap-update setup.

The page remembers the section and filters you used last. To bookmark a section, add `#o15`, `#gibh`,
`#results` or `#info` to the end of the address, e.g.
https://pitchside-app26.github.io/pitchside-backend/goals/#gibh

**Which fixtures each tab covers:**
- **Both tabs:** only 3pm (15:00 UK) kick-offs.
- **Goal in both halves:** also leaves out National League North and South, because there's no market for them.
- **What isn't affected:**
  - every fixture is still analysed and saved in the history;
  - each tab's track record counts only the fixtures that tab would have shown;
  - the summary count of fixtures analysed still includes them all.



If the page looks out of date, see "Something went wrong" below.

---

## Running it yourself

You don't have to: it runs automatically every Friday at 6pm UK time, and every
night for the next day's games. A day with fewer than six UK games gets only the
app's picks (with Europe's games in them): the report stays as it was. GitHub
starts scheduled jobs hours late, so the nightly run is listed three times and
goes by what's been done: it leaves picks alone while any of their games are
still to start, or if they're for a later day.

- **↻ (top right of the report):** updates the report for the next day with at least six games still to kick off. It shows progress at the bottom of the
  screen and reloads the page when the new report is up (about a minute).
- **Results → Check results now:** marks finished games straight away, instead of waiting for the next morning (midweek) or Sunday 7pm.
- **Info → Run for another date:** pick a date, then tap **Update report**.

**First time on a phone or browser:** these buttons need a one-time setup (about 2 minutes). Tapping one takes
you to **Info → One-tap updates**: follow the five steps, paste the token and tap **Save**. The token:
- is stored only in that browser, never in the code or on the page;
- can only manage this repo's workflow runs (start, check, cancel). It can't change code or read your secrets.

If a button says the token was rejected, it has expired or was pasted wrong: paste a new one in Info.

**Without the token**, the setup card links to GitHub's Run workflow screen: tap **Run workflow**, optionally type
a date, then tap the green **Run workflow**. On a phone, use the browser rather than the GitHub app; tap "Desktop
site" in the browser menu if the button is missing.

---

## The bet slip and "My bets"

Each accumulator card works as a checklist while you place the bet:

- **Tap the circle** next to a leg once it's on the bookmaker's slip. The bar under the card counts them, e.g.
  "20-fold · 12 of 20 ticked".
- **✕ (can't get this):** the leg is crossed out and the next reserve comes in. Use this when a leg is too short
  for a boost or not offered. **↺** puts it back.
- **+ on a reserve:** adds it as an extra leg, e.g. playing an 8-fold from a 6-fold. **−** takes it off again.
- **Log bet:**
  1. Pick the bookmaker. SpreadEx is pre-selected for Over 1.5 and Sky Bet for GIBH, and the last one you used
     for each market is remembered. Bet365, BetFred, BoyleSports and "Other" are in the list.
  2. Enter the stake.
  3. Enter the **return shown on the bet slip**, so boosts are included exactly.

  The bet is saved with its exact legs and appears under **Results → My bets**.

**Prices v ratings** (Results tab): seven weeks of results showed our ratings don't pick Over 1.5 legs that
land more often than other 3pm games do. This tests whether the bookmaker's price does. Every football slip you
upload and confirm on **My bets** records each leg's price in `data/placed_legs.csv` (no stakes). The first 40
rows were typed in from the 31 Oct and 7 Nov SpreadEx screenshots. The Results tab sets each priced Over 1.5
leg against its graded result, once by price and once by our rating. If short prices land more often than high
ratings do, rank legs by price. It needs about 100 legs before it means much. Bets logged only on this page
have no prices, so upload the slip as well if you want a bet in the test.

**Where your bets are kept:** only in your phone's browser. They're never uploaded, because the repo and the site
are public. Clearing browser data deletes them, so use **Info → My bets backup → Back up** now and then; the same
file moves them to another phone. **Restore** never duplicates a bet that's already there.

Coming next: settling each bet (won/lost) and profit and loss, by market and bookmaker.

To change the bookmaker list or the defaults, edit `betting:` in `config.yaml`.

---

## Changing the thresholds

All the numbers you might want to change are in one file,
[`football_goals/config.yaml`](config.yaml).

1. Open the file on GitHub and tap the **pencil** (Edit) icon.
2. Change a number. For example, set `over_1_5_highlight: 75` to `80`.
3. Tap **Commit changes**.

The next run uses the new value. The settings are:

| Setting | What it does | Default |
|---|---|---|
| `markets:` `over_1_5:` `kickoffs` | UK kick-off times the Over 1.5 tab covers (`[]` = all) | `["15:00"]` |
| `markets:` `gibh:` `kickoffs` | UK kick-off times the GIBH tab covers | `["15:00"]` |
| `markets:` `gibh:` `exclude_leagues` | Leagues left off the GIBH tab | National League North, South |
| `over_1_5_highlight` | Over 1.5 form at or above this is highlighted | 75 |
| `gibh_highlight` | GIBH combined % at or above this is highlighted | 62 |
| `shrink_games:` `gibh` | How hard each team's GIBH rate is pulled towards its league average, in games (0 = raw rates) | 25 |
| `min_games` | Teams with fewer league games than this are flagged | 6 |
| `accumulator:` `max_legs` | Games in the Over 1.5 accumulator (a SpreadEx slip holds 20 at most) | 20 |
| `accumulator:` `min_legs` | If fewer than that qualify it takes all that do, down to this many; below it there's no accumulator | 16 |
| `accumulator:` `reserves` | Spares listed under it | 10 |
| `accumulator:` `fill_reserves_below_line` | If fewer reserves reach the minimum, top the list up with the best fixtures just under it (marked "below 75%") | true |
| `accumulator:` `note` | Reminder shown on the Over 1.5 accumulator card (`""` hides it) | the SpreadEx boost rule |
| `accumulator:` `min_combined_pct` | Lowest Over 1.5 form allowed in it | 75 |
| `gibh_accumulator:` `min_legs` / `max_legs` | Size of the goal-in-both-halves accumulator | 6 / 6 |
| `gibh_accumulator:` `reserves` | Reserves listed under it | 2 |
| `gibh_accumulator:` `min_combined_pct` | Lowest GIBH combined % allowed in it | 62 |
| `require_min_games` (in each) | `true` keeps flagged (low-game) teams out of that accumulator | true |
| `odds: enabled` | `true` adds an Over 1.5 price column (see Odds below) | false |
| `odds: min_price` | Only put a leg in the accumulator if its price is better than this | 1.0 (off) |
| `max_results_age_days` | Warn if a league's newest result is older than this and can't be confirmed | 9 |

Keep the spacing exactly as it is. Only change the number after the colon.

---

## How the numbers work

Everything uses this season's league games only.

**Over 1.5 form** is the chance of 2 or more goals, from goals scored and conceded
(`ranking.py`):
1. Each team's goals scored and conceded a game, against its league's average, with 20
   average games mixed in so a short run doesn't count for too much.
2. The home side's scoring against the away side's conceding, and the other way
   round, gives the goals to expect.
3. The chance of 2 or more that follows, corrected to match how often such games
   have landed since 2019-20.

Until 2 January 2027 it was how often each team's games had gone over 1.5, which
treats a 5-4 and a 1-1 the same. On the same 228 Saturdays, the top 20 landed 78.6% of
the time on goals and 77.1% on the old score: a gap of 1.5 points, give or take
0.9. Games on 82%+ landed 85% on goals, while the old score levelled off at about 80%.
`o15_form` in `history.csv` is `goals` for rows on the new score and blank for the
old. They run on different scales, so the tables by score never mix them: they stay on
the old one until 30 results are in on the new.

**GIBH form** = games with a goal in each half ÷ games played, averaged over the two
teams. Second-half goals = full-time total minus half-time total. Each team's
record is pulled towards its league's average: (hits + 25 × league rate) ÷
(games + 25). Without that the top of the list is mostly teams that have run hot
by chance: from 3 to 17 October, legs rated 78% landed 50%. The fixture detail
also has the same from the home team's home games and the away team's away games.

- **Flags**: a team with fewer than 6 games, or a league whose data checks failed.

**The accumulators** work the same way for each market:
- they take the fixtures at or above the minimum form score, highest first;
- they leave out flagged teams and any league whose data check failed;
- with enough fixtures, they build a fold plus reserves; otherwise they say how many qualified and list them;
- reserves are in order, so swap in the top one first. If too few reach the minimum, the list is topped up with the best fixtures just under it, each marked "below 75%".

The Over 1.5 card also shows the SpreadEx boost rule: one leg shorter than
1/10 cancels the boost for the whole acca.

**Check SpreadEx prices** (under both Over 1.5 rankings) shows SpreadEx's price
beside each leg, offers to swap out any that would cancel the boost, and gives
an **Open in SpreadEx** button. That loads the ticked legs, or all of them if none
are ticked, onto a SpreadEx slip; the stake and placing the bet are done there.
It needs the My bets passcode, because SpreadEx's terms don't allow its prices to
be published: they are fetched through the relay when asked for and are never in
this repo or on the public page. The page part is
`nfl_prop_engine/site/prices.js`, the relay part `relay/spreadex.js`.

The two folds are different sizes:
- **Over 1.5:** the 20 games with the best form, at 75%+ (16–19 when fewer qualify).
- **Goal in both halves:** a 6-fold at 62%+.

The GIBH fold is smaller on purpose: GIBH legs land far less often, so each
extra leg costs far more.

**Picked on form, not price.** The Over 1.5 picks are the games with the
highest form score: the chance of 2 or more goals, from how many both teams
score and concede. The card, the app and
the list of every game all show that score and run in that order. Price does one
thing only: the app leaves out a game shorter than 1/10, because it would cancel
SpreadEx's boost, and says which ones it left out.

**Chance all the picks land.** For Over 1.5 this comes from the bookmakers'
average over/under 2.5 goals prices, or from form where there are none (National
League North and South, and every league early in the week). Prices are corrected to
match how often such games landed since 2019-20. On 4,560 form-picked games on
past Saturdays they said 78.5% and 78.6% landed. They know more about one day's game than
form does (injuries, weather, who's rested). The GIBH card, which
has no prices, goes by how often games rated as highly have landed so far.

**Ranking by price, for comparison.** Each run also notes what it would have
picked on those prices, leaving out games at 87% or more (usually
shorter than 1/10). It isn't shown as a set of picks. On 228 past Saturdays its top 20
landed 80% of the time, against 79% for form (`python -m football_goals.backtest`;
North and South aren't in that data). Form is used all the same, by choice. The settings are under `ranking_trial` in `config.yaml`; `enabled: false` stops it.

**Picks v games left out**, in Results, checks whether form, or ranking by price,
beats the games it passed over. The "luck" figure is how big a gap chance alone could
easily produce. At 20 picks a week it takes more than a season to separate the
two on results alone, so the backtest is the better guide.

**The track record**, in the Results section, shows hit rates:
- by market
- by league
- by form score (below 75, 75–80, 80–85, 85–90, 90+)

Each one is compared with the **league average**: that league's season-to-date
rate at the time of the report. If a band doesn't beat its league average,
the selection isn't adding anything.

The estimates were introduced for 24 October. The three weeks before were
rescored the same way, from the team records saved in each week's report,
so every band compares like with like. The legs that were bet are unchanged.

---


## Building accas

The app (`nfl_prop_engine/site/tracker.html`, the goals page's **Build** button)
builds shorter accumulators at bigger odds from this report: wins, over and under
goals, both teams to score and corners. Over 1.5s are left out, as they have their own.

`cups.py` adds the FA Cup, EFL Cup, Scottish Cup and the three UEFA cups for the app
alone. Clubs from different leagues can't be compared on form, so these games go by
SpreadEx's price only and say "No form". The UEFA ones count as Europe's.
`europe.py` adds 13 European leagues' games for the app alone; the report, its
accumulators and its track record are still UK only. The app uses them when there
are fewer than 12 UK games left, or always or never, under **Change**.
Each run writes `site/today.json` for it: every game's chances and form, and the
Over 1.5 picks. It has no prices in it. The app fetches SpreadEx's (passcode only)
and finds the likeliest set of bets, one per game, that pays what Dan wants: six
picks at 20/1 to start with.

How it decides (`builder.py` for each game's chances and form,
`nfl_prop_engine/site/builder.js` for the rest):
- A bet's chance is SpreadEx's own price with the margin taken off. On 24,000 past
  games nothing improved on a current price: with it known, form added nothing.
- Form chooses between bets. Each is ranked halfway between its price's chance and
  its form's. If form is 8 or more points short of the price, it's tagged "Form
  doesn't back this price" and never picked automatically. Nor is a bet under 45%,
  unless the odds asked for need one. On past seasons none of this cost anything.
- Form means the whole season, not the last few games: picks made on the last six
  landed less often (wins: 56% against 61%).
- Corners aren't among the markets in SpreadEx's boost terms, so the page counts
  the boost as lost if there's one in the acca. SpreadEx prices them for the
  bigger leagues only.

What to expect: run over 2019-27 on bet365's prices, six picks at just over 20/1
landed about 1 time in 30 to 37. That's below break-even, with or without the boost.

## Data sources, and why

| Leagues | Results with half-time scores | Fixtures and postponements | Published table used to check the data |
|---|---|---|---|
| Premier League, Championship, League One, League Two, National League | football-data.co.uk | football-data.co.uk, cross-checked with ESPN | ESPN |
| Scottish Premiership, Championship | football-data.co.uk | football-data.co.uk, cross-checked with ESPN | ESPN |
| Scottish League One, League Two | football-data.co.uk | football-data.co.uk only (ESPN doesn't cover them) | BBC Sport |
| National League North, South | LiveScore (backup: API-Football, paid) | LiveScore | BBC Sport |

- **football-data.co.uk** is free, has kept the same CSV format for over 20
  years, and includes half-time scores. In October 2026 every row in all 9 of
  these leagues had a half-time score.
- **ESPN** (free, no key) catches postponements and gives exact kick-off
  times. Its league table lets the report confirm that every club's played,
  scored and conceded figures match. That match proves no recent result is
  missing.
- **BBC Sport** (free) supplies the league table for the leagues ESPN doesn't cover.
- **LiveScore** is the only free source found that has half-time scores for
  National League North and South *and* can be reached from GitHub. It is an
  unofficial feed, so the report checks it every run:
  - it compares LiveScore's National League results with football-data.co.uk's,
    full-time and half-time, and shows the match rate in the data checks;
  - if fewer than 97% match, North/South are flagged and kept out of both accumulators;
  - North/South are also checked against BBC's table.

  Finished match days are saved in `data/livescore/`, so each day is only downloaded once.
- **API-Football** is the backup for North/South. It is used only if LiveScore
  fails, and only with a paid key: its free plan doesn't include the current season.
- **Sofascore** is not used: it blocks GitHub's servers (403).
- **SoccerSTATS** and **worldfootball.net** are not used. Both block GitHub's
  servers ("Just a moment…" Cloudflare page, error 403), so they can't be used
  automatically.

### Checks on every run

- **Right league:**
  - the club count is right (20, 24, 12 or 10);
  - every club in the published table matches a club in the results;
  - each club's games played, goals scored and goals conceded match the table.
- **Consistent:**
  - no club has played far more or fewer games than the rest;
  - no duplicate results;
  - every club in a fixture exists in that league's results.
- **Up to date:**
  - the table check above confirms it;
  - the report also shows each league's newest result date and when the source file was last updated.
- **If a league fails** to load or fails a check, a box at the **top** of the
  report says so. Its fixtures are flagged and kept out of both accumulators.
  Everything else still appears.
- **Raw downloads** from every run are kept for 30 days. They are under "Artifacts" on the run's page in the Actions tab.
- **Network failures:** each download is retried 4 times, waiting 2s, 4s, 8s and 16s.

---

## National League North and South

These come from LiveScore and need no key.

If LiveScore ever stops working, the report says so at the top and tries
API-Football instead. API-Football's free plan doesn't cover the current
season, so that backup only works with a paid plan (around $19/month). The
`API_FOOTBALL_KEY` secret is already set up; upgrading on the API-Football
website is all it would take.

---

## Odds (optional, off by default)

Prices use **The Odds API**, with the same `ODDS_API_KEY` secret as the NFL engine. Coverage checked in October 2026:

- **Priced:** Premier League, Championship, League One, League Two, Scottish Premiership.
- **Not priced:** National League, National League North/South, and Scottish Championship, League One and League Two. The report lists these as unpriced.
- Prices are only for **Over 1.5**. The goal-in-both-halves tab never shows prices.
- The 1.5 line only comes from the "alternate totals" market, which is charged
  per match. That's about 1 credit per priced fixture, so 10–40 credits a week.
- **The credits are shared with the NFL engine.** It had about 490 left this month.
- Only real quoted prices are shown (the best UK price across bookmakers). Nothing is estimated.

To turn odds on, set `odds: enabled: true` in `config.yaml`. To keep weaker
prices out of the Over 1.5 accumulator, set `min_price`; for example `1.20` only
accepts legs priced above 1.20.

---

## Something went wrong?

1. Open the **Actions** tab and tap the latest run.
2. **A green tick** means the run worked. If the page still looks old, wait a minute and refresh.
3. **A red cross** means the run failed:
   - tap the run, then the failed step, to read the log;
   - each line starts with a time and a level (`INFO`, `WARNING`, `ERROR`) and names the league it concerns.
4. A **league missing** from the report is listed in the red box at the top, with the reason.

---

## Files (for whoever maintains this)

| File | What it is |
|---|---|
| `config.yaml` | the editable settings |
| `run_report.py` | the weekly report |
| `grade_results.py` | the results run: mornings after midweek games, and Sunday evening |
| `stats.py` | the calculations |
| `ranking.py` | the new Over 1.5 ranking and fair prices |
| `backtest.py` | tests the rankings on past seasons and refits the new one's corrections |
| `validate.py` | the data checks |
| `sources/` | one file per data source |
| `render.py` | HTML, CSV and Actions summary |
| `history.py` | the running record |
| `data/history.csv` | every analysed fixture and how it landed. GitHub shows it as a table. |
| `site/` | the published pages |
| `tests/` | unit tests: `python -m pytest football_goals/tests` |
