// Copies the app's bet-following code into the relay, which Cloudflare builds
// from this folder alone:  node relay/copy-shared.mjs
import { copyFileSync } from "node:fs";
for (const file of ["tracker-core.js", "scores.js"]) {
  copyFileSync(new URL(`../nfl_prop_engine/site/${file}`, import.meta.url), new URL(`./shared/${file}`, import.meta.url));
}
