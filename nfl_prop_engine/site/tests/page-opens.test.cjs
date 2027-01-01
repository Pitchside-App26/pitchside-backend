// Nothing from another site may hold up a page: with Google's fonts slow, My bets stayed blank.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

for (const page of ["nfl_prop_engine/site/tracker.html", "nfl_prop_engine/site/index.html", "football_goals/site/index.html"]) {
  test(`${page} draws without waiting for another site`, () => {
    const html = fs.readFileSync(path.join(__dirname, "../../..", page), "utf8");
    for (const [tag] of html.matchAll(/<link[^>]*rel=["']?stylesheet[^>]*>/g)) assert.match(tag, /media=["']?print["']? onload=/);
    for (const [tag] of html.matchAll(/<script[^>]*src=["']?https?:[^>]*>/g)) assert.match(tag, / (async|defer)/);
  });
}
