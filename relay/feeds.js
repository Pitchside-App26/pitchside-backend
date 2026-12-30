// Where the relay's scores come from: LiveScore and ESPN, asked from Cloudflare's servers.
// The Worker passes them to the page; follow.js reads them for the alerts.

const HEADERS = { "accept": "application/json", "user-agent": "Mozilla/5.0 (pitchside bet tracker relay)" };
const LIVESCORE = "https://prod-public-api.livescore.com/v1/api/app";
export const ESPN = "https://site.api.espn.com/apis/site/v2/sports/";

const LEAGUES = {
  "England|National League: North": "north",
  "England|National League: South": "south",
  "Scotland|League 1": "sco3",
  "Scotland|League 2": "sco4",
  "Netherlands|Eerste Divisie": "ned2",  // ESPN has it too, but corners per half come from LiveScore
  // Leagues ESPN covers, also passed on for bets that need corners per half
  // (only legs that name these as their league use them).
  "England|Premier League": "eng1", "England|Championship": "eng2",
  "England|League One": "eng3", "England|League 1": "eng3", "England|League Two": "eng4", "England|League 2": "eng4",
  "Scotland|Premiership": "sco1", "Scotland|Championship": "sco2",
  // ESPN had a National League goal about 4 minutes late (28 Dec 2026): the page shows a goal as soon as either has it.
  "England|National League": "eng5",
};

// European football ESPN doesn't carry at all (13 Dec 2026: Anorthosis v AEL
// Limassol, Cyprus "1st Division"). Every league in these countries goes out as
// "other"; the tracker matches the clubs by name, so the league doesn't matter.
const OTHER_COUNTRIES = new Set([
  "Cyprus", "Israel", "Romania", "Bulgaria", "Croatia", "Serbia", "Poland", "Czech Republic", "Slovakia",
  "Slovenia", "Hungary", "Ukraine", "Malta", "Bosnia and Herzegovina", "Montenegro", "North Macedonia",
  "Albania", "Kosovo", "Georgia", "Armenia", "Azerbaijan", "Kazakhstan", "Moldova", "Belarus", "Lithuania",
  "Latvia", "Estonia", "Finland", "Iceland", "Republic of Ireland", "Northern Ireland", "Wales",
  "Luxembourg", "Faroe Islands", "Gibraltar", "San Marino",
]);

export function pickMatches(feed) {
  const num = v => (/^\d+$/.test(String(v ?? "").trim()) ? Number(v) : null);
  const out = [];
  for (const stage of (feed && feed.Stages) || []) {
    const league = LEAGUES[`${stage.Cnm}|${stage.Snm}`] || (OTHER_COUNTRIES.has(stage.Cnm) ? "other" : null);
    if (!league) continue;
    for (const e of stage.Events || []) {
      out.push({
        league,
        id: String(e.Eid),
        home: ((e.T1 || [])[0] || {}).Nm || "",
        away: ((e.T2 || [])[0] || {}).Nm || "",
        status: String(e.Eps ?? ""),          // "NS", "15:00", "23'", "HT", "FT", "AET", "Postp." ...
        kickoff: String(e.Esd ?? ""),         // YYYYMMDDhhmmss, UTC
        homeGoals: num(e.Tr1), awayGoals: num(e.Tr2),
        homeHT: num(e.Trh1), awayHT: num(e.Trh2),
        homeFT90: num(e.Tr1OR), awayFT90: num(e.Tr2OR),  // 90-minute score, when a match went to extra time
      });
    }
  }
  return out;
}

// ESPN pages the tracker reads. Browsers on the tracker's site get no CORS
// permission from ESPN (seen 18 Dec 2026: every request blocked, though a
// server's requests are answered), so they come through here. Only these three
// pages are passed on (a day's scores or the NFL's current week, one match, one
// club's squad): this is not an open proxy.
const ESPN_PATH = /^(football\/nfl\/scoreboard$|(soccer\/[a-z0-9._]{2,40}|football\/nfl)\/(scoreboard\?dates=\d{8}|summary\?event=\d{1,12}|teams\/\d{1,8}\/roster)$)/;
export const espnAllowed = path => ESPN_PATH.test(path);

// [[home, away] 1st half, [home, away] 2nd half] corners, or null before kick-off.
export function halfCorners(json) {
  const teams = (json && json.PStat) || [];
  if (teams.length < 2) return null;
  const cos = (team, half) => Number(((team || {})[half] || {}).Cos) || 0;
  return [[cos(teams[0], "1"), cos(teams[1], "1")], [cos(teams[0], "2"), cos(teams[1], "2")]];
}

async function livescore(path) {
  const up = await fetch(`${LIVESCORE}/${path}`, { headers: HEADERS });
  if (!up.ok) throw new Error(`LiveScore answered ${up.status}`);
  return up.json();
}
export const liveScoreDay = async date => ({ date, fetched: new Date().toISOString(), matches: pickMatches(await livescore(`date/soccer/${date}/0`)) });
export const liveScoreCorners = async id => ({ event: id, corners: halfCorners(await livescore(`statistics/soccer/${id}`)) });

// One of ESPN's pages, as text. It now and then fails a request in a burst: up to three tries.
export async function espnText(path) {
  let up;
  for (let attempt = 0; attempt < 3; attempt++) {
    up = await fetch(ESPN + path, { headers: HEADERS });
    if (up.ok) return up.text();
    await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
  }
  throw new Error(`ESPN answered ${up.status}`);
}
