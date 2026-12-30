/* Shows alerts sent to the phone by the relay (relay/alerts.js), even with
   the page closed or the phone locked. It does nothing else: pages load
   straight from the web, exactly as without it. */
"use strict";
const LOG = "alert-log";   // what arrived and when, for the page to show

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

function late(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s} second${s === 1 ? "" : "s"}` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

// One entry each (for a bet, its latest): a phone that's been asleep gets several alerts at the same
// moment, and a shared list would lose all but one of them.
async function keep(entry) {
  const cache = await caches.open(LOG);
  await cache.put(`alert-log/${entry.id}`, new Response(JSON.stringify(entry)));
}

self.addEventListener("push", e => {
  const arrived = Date.now();
  let msg = {};
  try { msg = e.data.json(); } catch (err) { /* shown as a plain alert below */ }
  const test = msg.kind === "test";
  const title = test ? `Test alert ${msg.n} of ${msg.of}` : msg.title || "My bets";
  const sent = test && new Date(msg.sent).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const body = test ? `Sent at ${sent}, arrived ${late(arrived - msg.sent)} later.` : msg.body || "Open My bets for the latest.";
  e.waitUntil(Promise.all([
    self.registration.showNotification(title, { body, tag: msg.id || "my-bets", renotify: true, icon: "icons/bets-192.png", badge: "icons/badge-96.png",
      timestamp: msg.sent || arrived }),
    msg.id ? keep({ id: msg.id, sent: msg.sent, arrived }) : null,
  ]));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const page = open.find(c => new URL(c.url).pathname.endsWith("/tracker.html"));
    return page ? page.focus() : self.clients.openWindow("tracker.html");
  })());
});
