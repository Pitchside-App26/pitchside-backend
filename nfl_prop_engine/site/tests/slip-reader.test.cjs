// Run with: node --test nfl_prop_engine/site/tests/slip-reader.test.cjs
"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("fs"), path = require("path");
const mod = { exports: {} };
new Function("module", fs.readFileSync(path.join(__dirname, "../slip-reader.js"), "utf8"))(mod);
const S = mod.exports;
const CASES = JSON.parse(fs.readFileSync(path.join(__dirname, "../../tests/slip_cases.json"), "utf8"));
const plain = v => JSON.parse(JSON.stringify(v));

test("the reading is tidied the way the GitHub reader does it", () => {
  const mine = plain(S.toSave(S.tidy(CASES.parsed, CASES.today)).slips);
  CASES.draft.forEach((slip, s) => {
    for (const k of ["sport", "bet_type", "bookmaker", "total_odds_text", "total_odds_decimal"]) assert.equal(mine[s][k], slip[k], k);
    slip.legs.forEach((leg, i) => {
      // The app keeps every field on every leg; the GitHub reader leaves the football-only ones off NFL legs.
      for (const [k, v] of Object.entries(leg)) assert.deepEqual(mine[s].legs[i][k], v === "" && k === "team" ? null : v, `slip ${s} leg ${i} ${k}`);
    });
  });
});

test("every kind of leg becomes the same tracker leg as the GitHub upload makes", () => {
  S.tidy(CASES.parsed, CASES.today).forEach((slip, i) => {
    const bet = plain(S.trackerBet(slip, CASES.games)), want = CASES.bets[i];
    assert.deepEqual(bet.legs, want.legs);
    // A bookmaker that isn't shown is guessed as bet365 there, and left open here.
    assert.deepEqual({ ...bet, legs: 0, book: 0 }, { ...want, legs: 0, book: 0 });
  });
});

test("odds, leagues, team names, markets and the instruction agree too", () => {
  for (const [raw, decimal] of CASES.odds) assert.equal(S.decimalOdds(raw), decimal, `odds "${raw}"`);
  for (const [name, league] of CASES.leagues) assert.equal(S.leagueOf(name), league, name);
  assert.deepEqual(Object.entries(S.NFL).sort(), CASES.teams);
  assert.deepEqual(Object.keys(S.MARKETS).sort(), CASES.markets);
  assert.equal(S.instruction(CASES.today), CASES.instruction);
});

test("legs can be shown as they arrive: any cut-off reading gives the part that's finished", () => {
  const whole = { is_bet_slip: true, week: null, slips: [{ sport: "nfl", legs: [
    { player: 'Amon-Ra "Sun God" St. Brown', line: 57.5, team: null, choices: [{ label: "a, b: {c}", value: "x\\" }] }, { player: "Zoë [2]", line: -1, sub_on: false }] }], unclear: null };
  for (const text of [JSON.stringify(whole), JSON.stringify(whole, null, 2)]) {
    let most = 0;
    for (let n = 0; n <= text.length; n++) {
      const got = S.partial(text.slice(0, n));
      if (got === undefined) { assert.equal(most, 0, `lost what it had at ${n}`); continue; }
      const legs = ((got.slips || [])[0] || {}).legs || [];
      assert.ok(legs.length >= most); most = legs.length;
      for (const [i, leg] of legs.entries()) for (const k in leg) if (k !== "choices") assert.deepEqual(leg[k], whole.slips[0].legs[i][k]);
    }
    assert.deepEqual(S.partial(text), whole);
  }
});

test("Claude's stream is put back together however it's cut up, and its errors are noticed", () => {
  const event = e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
  const delta = d => event({ type: "content_block_delta", index: 0, delta: d });
  const stream = event({ type: "message_start" }) + delta({ type: "thinking_delta", thinking: "hm" }) + event({ type: "ping" })
    + delta({ type: "text_delta", text: '{"a":' }) + delta({ type: "text_delta", text: ' "£1\\n"}' }) + event({ type: "message_delta", delta: { stop_reason: "end_turn" } });
  for (const size of [1, 7, 4000]) {
    const heard = S.listener();
    for (let i = 0; i < stream.length; i += size) heard.push(stream.slice(i, i + size));
    assert.deepEqual([JSON.parse(heard.text), heard.stop, heard.error], [{ a: "£1\n" }, "end_turn", null]);
  }
  const heard = S.listener();
  heard.push(event({ type: "error", error: { type: "overloaded_error" } }));
  assert.equal(heard.error, "overloaded_error");
});

test("stakes and returns never get into what's saved", () => {
  const parsed = plain(CASES.parsed);
  for (const slip of parsed.slips) Object.assign(slip, { stake_gbp: 1234.56, potential_returns_gbp: 98765.43 });
  const slips = S.tidy(parsed, CASES.today);
  assert.equal(slips[0].stake, 1234.56);
  assert.doesNotMatch(JSON.stringify([S.toSave(slips), slips.map(s => S.trackerBet(s, CASES.games))]), /1234|98765|stake|return/i);
});

test("the slip's own sums show up a misread price", () => {
  const [slip] = S.tidy({ slips: [{ sport: "football", bet_type: "accumulator", total_odds: "3/1", legs: ["1/1", "1/1"].map(odds => ({ market: "btts", side: "yes", odds })) }] }, CASES.today);
  assert.equal(S.oddsProblem(slip), "");
  assert.match(S.oddsProblem({ ...slip, total_odds_decimal: 9 }), /multiply to 4\.00/);
  assert.equal(S.oddsProblem({ ...slip, stake: 10, ret: 40 }), "");
  assert.match(S.oddsProblem({ ...slip, stake: 10, ret: 90 }), /don't add up/);
});

test("a boosted acca's return isn't taken for a misread one", () => {
  for (const c of CASES.sums) {
    const slip = { bet_type: c.bet_type, legs: Array.from({ length: c.legs }, () => ({ book_price: null })), total_odds_decimal: c.total, stake: c.stake, ret: c.returns };
    assert.equal(S.oddsProblem(slip) !== "", c.wrong, c.why);
  }
});

test("an answer sets the leg, and a leg with something missing says what", () => {
  const leg = { market: "footballer_fouls_committed", player: "Xaver Schlager", side: "over", book_line: null, game: "Man Utd v Nottm Forest" };
  assert.equal(S.gap(leg, "football"), "What's the number on this one?");
  S.setField(leg, "line", "1.5");
  assert.deepEqual([leg.book_line, S.gap(leg, "football"), S.isSet(leg, { field: "line", value: "1.5" }), S.isSet(leg, { field: "line", value: "0.5" })], [1.5, "", true, false]);
  S.setField(leg, "player", ""); assert.equal(S.gap(leg, "football"), "Which player is this?");
  assert.equal(S.gap({ market: "match_goals", side: "over", book_line: 1.5, game: null }, "football"), "Which match is this?");
  assert.equal(S.gap({ market: "match_result", side: "other", team: "Leeds", game: "Arsenal v Chelsea" }, "football"), "Which team is this on?");
  assert.equal(S.gap({ market: "other", side: "other" }, "football"), "");
  // Every leg that comes through as followed has no gap, and the other way round.
  for (const slip of S.tidy(CASES.parsed, CASES.today)) for (const l of slip.legs) {
    if (l.market === "other") continue;
    const made = S.legsOf(l, slip.sport, Object.keys(CASES.games))[0];
    if (made.note === "game not found" || l.side === "no") continue;
    assert.equal(made.type !== "other", S.gap(l, slip.sport) === "", `${l.market} ${l.side} ${l.book_line} ${l.team} ${l.game}`);
  }
});

test("an NFL leg goes on the game the slip names, or none: never another game of the same team", () => {
  const games = ["JAX@DAL", "LAR@SEA"];
  assert.equal(S.nflGame({ game: "Jaguars @ Cowboys", team: "Cowboys" }, games), "JAX@DAL");
  assert.equal(S.nflGame({ game: null, team: "Cowboys" }, games), "JAX@DAL");
  assert.equal(S.nflGame({ game: "Cowboys @ Rams", team: "Cowboys" }, games), null);
  assert.equal(S.nflGame({ game: "DAL@LAR", team: "Cowboys" }, games), null);
});
