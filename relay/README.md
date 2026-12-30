# Live relay for the lower leagues

The bet tracker gets live football scores from ESPN, which has no National
League North/South or Scottish League One/Two. LiveScore has all four (live
score, minute and half-time score), but it refuses requests made from a web
page, so the tracker can't read it directly.

`lower-leagues-worker.js` is a small relay that runs on Cloudflare's free
Workers plan. It fetches LiveScore from Cloudflare's servers, keeps only those
four leagues, and lets only the tracker's site read the answer. Each date is
cached for 8 seconds, so LiveScore sees at most eight requests a minute however
often the page refreshes. The free plan allows 100,000 requests a day; My bets
left open while games are on uses about 2,000 an hour.

## Setting it up from GitHub (no pasting; best on a phone)

1. Sign up at <https://dash.cloudflare.com/sign-up> (free, no card).
2. Menu -> **Compute** -> **Workers & Pages** -> **Create** -> **Import a
   repository** (or "Continue with GitHub"). Connect GitHub and allow access
   to `Pitchside-App26/pitchside-backend`.
3. Pick that repository. In the setup screen:
   - Project name: `pitchside-live`
   - Root directory (under Advanced / Build settings): `relay`
   - Deploy command: `npx wrangler deploy` (usually filled in already)
   - Build command: leave empty
   - Build watch paths, if offered: `relay/*`, so only changes to the relay
     redeploy it.
   Tap **Create and deploy** / **Deploy**.
4. Check and send the address as in steps 4-5 below.

## Setting it up by pasting (easier on a computer)

1. **Sign up.** Go to <https://dash.cloudflare.com/sign-up> and create a free
   account (email and password; no card needed). Verify the email.
2. **Create the Worker.** In the dashboard open **Workers & Pages**, tap
   **Create**, then **Create Worker** (or "Start with Hello World!").
   Name it `pitchside-live` and tap **Deploy**.
3. **Paste the code.** Tap **Edit code**. Select everything in the editor and
   delete it. Open
   <https://raw.githubusercontent.com/Pitchside-App26/pitchside-backend/main/relay/lower-leagues-worker.js>,
   select all, copy, paste it into the editor, and tap **Deploy**.
4. **Check it.** Open your Worker's address with a date on the end, e.g.
   `https://pitchside-live.<your-name>.workers.dev/?date=20261114`. You should
   see the day's matches as text, starting `{"date":"20261114","matches":[`.
   (Scottish League One and Two that Saturday: Airdrieonians 2-0 Queen of the
   South, and so on.) If it says `LiveScore answered 403`, LiveScore is
   blocking Cloudflare: tell Claude, and we'll try another route.
5. **Send the address** (`https://pitchside-live.<your-name>.workers.dev`) to
   Claude. It goes into `LOWER_LEAGUE_RELAY` in
   `nfl_prop_engine/site/tracker.html`, and from then on legs in those four
   leagues are followed live on the tracker, half-time scores included.

## Alerts

`alerts.js` sends notifications to Dan's phone (Web Push), asked for with
`POST ?alerts=1` from the tracker's page only. My bets leaves its bets here
(`do: "follow"`, with the passcode): the picks only, never a stake, return or
price, and nothing gives them back out. A Durable Object (free plan) checks
them every 30 seconds while a followed match is on and every half hour in the
12 hours before kick-off, and sends one alert when a bet is down to its last
pick, wins, loses, or has a match called off. Anything new has to be there on
two checks running, so most goals that get ruled out never cause an alert.

`follow.js` decides what's news. It judges bets with the app's own code, copied
into `shared/` because Cloudflare builds this folder alone: after changing
`tracker-core.js` or `scores.js`, run `node relay/copy-shared.mjs` (a test fails
if it's forgotten).

There's also a delivery test (four alerts over an hour). The signing keys are
made on first use; there's nothing to set up and no secret to copy. It only
ever sends to the browsers' own push services. Pasting
`lower-leagues-worker.js` by hand no longer works on its own because of this
second file: deploy from GitHub. Tests: `node --test relay/tests/alerts.test.mjs`.

## SpreadEx prices

`spreadex.js` is behind the app's accas and **Check SpreadEx prices** on the
goals page (`POST ?prices=1`). It reads the public pages of SpreadEx's mobile
site for the prices of each game's bets (over 1.5; wins, goals, both teams to
score and corners) and the codes that put them on a slip. It never logs
in, sets a stake or places a bet. Prices go only to someone with the passcode
below, and are kept for 30 seconds. `GET ?prices=1` says whether SpreadEx is
answering and which leagues it has, without any prices. If SpreadEx changes its
site, this is what stops working; the rest of the page carries on.

## Bet slips

`uploads.js` is behind **Add bet** on My bets. It passes the screenshots to
Claude, streams the reading back, and keeps the bets Dan adds (a second Durable
Object, free plan) for 60 days. Screenshots aren't kept or logged here. Stakes
and returns are thrown away if they're ever sent: anyone can read the saved
bets at `?uploads=1`, as they can `bets.json`.

**Setting it up (once).** Until both secrets are there, My bets shows the
GitHub upload instead.

1. Make a key at <https://platform.claude.com/settings/keys>, named e.g.
   `My bets`, and copy it.
2. In Cloudflare open **Workers & Pages** -> `pitchside-live` -> **Settings**
   -> **Variables and Secrets** -> **Add**. Add two, both of type **Secret**:
   - `ANTHROPIC_API_KEY`: the key
   - `UPLOAD_PASSCODE`: anything of 8 characters or more. My bets asks for it
     once per phone. It stops strangers spending the Claude credit.
3. Tap **Deploy**.

Both survive later deploys. Changing the passcode signs every phone out.
10 wrong passcodes from one address lock it out for an hour, and 60 readings a
day is the most it will send to Claude.

`slip-prompt.js` (what Claude is told, and the model) is made from
`nfl_prop_engine/bet_slips.py`, which the GitHub upload uses too: change it
there, then run `python export_reader.py` in `nfl_prop_engine/`. Tests:
`node --test relay/tests/uploads.test.mjs`.

## Notes

- Browsers only let the tracker's site
  (`https://pitchside-app26.github.io`) use the relay; other websites can't.
- If LiveScore changes its feed, the tracker shows those legs as "match not
  found on the live feed" rather than anything wrong. The goals report uses
  the same feed for grading (`football_goals/sources/livescore.py`), so a
  change would show up there too.
- To change the code later, edit it in the Cloudflare dashboard the same way
  (Edit code, paste, Deploy). The address stays the same.
