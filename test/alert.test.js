import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import * as desk from "../scripts/desk.js";
import { alertOwner, broken } from "../src/alert.js";
import { checkCorrection } from "../public/validate.js";
import { publish } from "../src/entries.js";
import { readFeed } from "../src/feed.js";
import { testEnv, record } from "./help/env.js";
import { NOW, save } from "./help/feed.js";

const HOUR = 36e5, iso = (n) => new Date(n).toISOString();
const mailbox = (extra = {}) => { const sent = []; return Object.assign(testEnv({ ALERT_TO: "owner@example.com", ALERTS: { async send(m) { sent.push(m); return { messageId: "1" }; } }, ...extra }), { sent }); };
const post = (env, path, body) => worker.fetch(new Request("https://whosbreached.com" + path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "192.0.2.1" }, body: JSON.stringify(body) }), env, { waitUntil() {} });
const entry = async (env, name = "Example Corp") => { await save(env, [record({ victim: { name } })]); return (await desk.find(env, name))[0].id; };
const wrong = (id, o = {}) => ({ entry: id, problem: "facts", about: "The attack was on 3 December, not on 5 December.", proof: "https://example.com/statement", email: "press@example.com", ours: true, ...o });

test("a correction: what it must say", () => {
  assert.ok(checkCorrection(wrong("inc-1")).value); assert.deepEqual(Object.keys(checkCorrection({}).errors).sort(), ["about", "entry", "problem"]);
  assert.equal(checkCorrection(wrong("inc-1", { proof: "", email: "", ours: "yes" })).value.ours, false);
  for (const o of [{ entry: "a'; --" }, { problem: "constructor" }, { proof: "javascript:alert(1)" }, { proof: "https://10.0.0.1/" }, { email: "a@b" }, { email: "a b@example.com" }, { email: "a@example.com,b@example.com" }]) assert.ok(checkCorrection(wrong("inc-1", o)).errors, JSON.stringify(o));
});
test("a correction waits for the reviewer, shows nowhere, and is tied to an entry on the site", async () => {
  const env = testEnv(), id = await entry(env); await publish(env); const before = await env.DATA.get("month:2026-12");
  assert.equal((await post(env, "/api/corrections", wrong("nothing-here"))).status, 404); assert.equal((await post(env, "/api/corrections", wrong(id, { about: "" }))).status, 422);
  assert.equal((await post(env, "/api/corrections", wrong(id, { org: "Someone Else", website: "" }))).status, 201);
  const { waiting: [w, ...more] } = await desk.overview(env); assert.equal(more.length, 0); assert.match(w.id, /^c-/); assert.deepEqual([w.org, w.entry, w.date, w.ours], ["Example Corp", id, "2026-12-05", true]);
  await publish(env); assert.equal(await env.DATA.get("month:2026-12"), before);
  await desk.reject(env, w.id); assert.equal((await env.DB.prepare("SELECT count(*) AS n FROM suggestions").first()).n, 0, "the report goes, its address with it");
});
test("each kind of report has its own limit, and Turnstile guards both", async () => {
  const env = testEnv(), id = await entry(env); let last;
  for (let n = 0; n < 11; n++) last = await post(env, "/api/corrections", wrong(id, { about: `This is report number ${n} about it.` })); assert.equal(last.status, 429);
  assert.equal((await post(env, "/api/suggestions", { org: "New Co", country: "SG", date: "2026-12-20", news: "https://news.example.com/n", logoUrl: "https://example.com/l.png", summary: "New Co was attacked, it says." })).status, 201);
  const shut = testEnv({ TURNSTILE_SITEKEY: "a", TURNSTILE_SECRET: "b" }), there = await entry(shut); assert.equal((await post(shut, "/api/corrections", wrong(there))).status, 403);
});
test("what the reviewer corrects shows on the site, and no source changes it back", async () => {
  const env = testEnv(), r = record({ dates: { disclosed: "2026-12-05" } }), { feed } = await save(env, [r]), was = await desk.entry(env, r.id.toLowerCase());
  await env.DB.prepare("INSERT INTO suggestions (id, body, at) VALUES ('c-1', '{}', '2026-12-28')").run();
  assert.ok((await desk.correct(env, was, { ...was, summary: "" }, { from: "c-1" })).errors); assert.ok(await env.DB.prepare("SELECT 1 FROM suggestions").first());
  assert.ok((await desk.correct(env, was, { ...was, date: "2026-11-30", status: "denied", summary: "Example Corp says that it was not attacked." }, { from: "c-1" })).value); assert.equal(await env.DB.prepare("SELECT 1 FROM suggestions").first(), null);
  await publish(env); assert.equal(await env.DATA.get("month:2026-12"), "[]"); const [shown] = JSON.parse(await env.DATA.get("month:2026-11")); assert.deepEqual([shown.status, shown.summary, shown.sources.length], ["denied", "Example Corp says that it was not attacked.", 1]);
  const late = await desk.correct(env, was, { ...was, summary: "Written on an older version of the entry." }); assert.match(late.errors.entry, /nothing was saved/);
  feed.records.push({ ...r, summary: "Example Corp was attacked, with new wording from the feed." }); assert.deepEqual((await readFeed(env, { fetcher: feed.fetcher, now: NOW })).tally, { kept: 1 });
  assert.equal((await desk.entry(env, was.id)).status, "denied"); assert.equal(await desk.entry(env, "nope"), null);
});
test("a correction that comes too late saves nothing and keeps the report", async () => {
  const env = testEnv(), id = await entry(env), was = await desk.entry(env, id); await env.DB.prepare("INSERT INTO suggestions (id, body, at) VALUES ('c-1', '{}', '2026-12-28')").run();
  await env.DB.prepare("UPDATE incidents SET gone = 'feed', rev = rev + 1").run();
  assert.match((await desk.correct(env, was, { ...was, summary: "Example Corp says that it was not attacked." }, { from: "c-1" })).errors.entry, /left the site/);
  assert.ok(await env.DB.prepare("SELECT 1 FROM suggestions").first()); const r = await env.DB.prepare("SELECT * FROM incidents").first(); assert.deepEqual([r.origin, r.summary], ["feed", was.summary]);
});
test("the owner hears of a report once, without the reader's words or address", async () => {
  const env = mailbox(), id = await entry(env); assert.equal(await alertOwner(env), "nothing new");
  await post(env, "/api/corrections", wrong(id)); await post(env, "/api/suggestions", { org: "New Co", country: "SG", date: "2026-12-20", news: "https://news.example.com/n", logoUrl: "https://example.com/l.png", summary: "New Co was attacked, it says." });
  const now = Date.now(); assert.equal(await alertOwner(env, { now }), "nothing new", "one that came in this minute waits for the next run");
  assert.equal(await alertOwner(env, { now: now + 2 * 6e4 }), "2 new reports"); assert.equal(await alertOwner(env, { now: now + 9 * 6e4 }), "nothing new");
  const [m, ...more] = env.sent; assert.equal(more.length, 0); assert.equal(m.to, "owner@example.com"); assert.equal(m.from.email, "alerts@whosbreached.com");
  assert.match(m.text, /Mistake in an entry: Example Corp, 2026-12-05, from someone who says they work there/); assert.match(m.text, /Missing attack: New Co, Singapore, 2026-12-20/); assert.match(m.text, /npm run review/);
  for (const s of ["press@example.com", "3 December", "news.example.com", "it says"]) assert.ok(!(m.text + m.subject).includes(s), s);
});
test("a source that stays down is told once, and again when it works", async () => {
  const env = mailbox(), at = (name, ok, error, fails = 9) => env.DB.prepare("INSERT INTO feeds (name, ok_at, error, fails) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (name) DO UPDATE SET ok_at = ?2, error = ?3, fails = ?4").bind(name, ok, error, fails).run();
  const outlet = (id, feed, ok, error, active = 1) => env.DB.prepare("INSERT INTO outlets (id, name, hosts, feed, ok_at, error, active) VALUES (?, ?, 'x.com', ?, ?, ?, ?)").bind(id, "Outlet " + id, feed, ok, error, active).run();
  await at("incident-details", iso(NOW - HOUR), "The feed answered 503."); await at("hibp", iso(NOW - 7 * HOUR), "It answered 503."); await outlet("a", "https://x.com/rss", iso(NOW - 3 * HOUR), "It can't be reached."); await outlet("p", "https://x.com/p", "", "It answered 404.", 0);
  assert.deepEqual(await broken(env, NOW), {}, "a hiccup isn't news"); await outlet("g1", "", iso(NOW - 30 * HOUR), "GDELT's index hasn't moved for days."); await outlet("g2", "", iso(NOW - 30 * HOUR), "GDELT's index hasn't moved for days.");
  const later = NOW + 24 * HOUR; assert.equal(await alertOwner(env, { now: later }), "4 sources not coming in"); assert.match(env.sent[0].text, /Incident Details: The feed answered 503\. Last good check: 2026-12-27 23:00 UTC/); assert.equal(env.sent[0].text.match(/GDELT, for/g).length, 1);
  assert.equal(await alertOwner(env, { now: later + 9e5 }), "nothing new"); await at("incident-details", iso(later), "", 0);
  assert.equal(await alertOwner(env, { now: later + HOUR }), "1 source back"); assert.match(env.sent[1].text, /Working again: Incident Details\./); assert.equal(env.sent.length, 2);
});
test("a paused, removed or new outlet: no word of it working, and a day's patience", async () => {
  const env = mailbox(), run = (sql) => env.DB.prepare(sql).run(), at = (h) => alertOwner(env, { now: NOW + h * HOUR }), add = (id, ok, error) => run(`INSERT INTO outlets (id, name, hosts, feed, ok_at, error) VALUES ('${id}', 'Outlet ${id}', 'x.com', 'https://x.com/${id}', '${ok}', '${error}')`);
  await add("a", iso(NOW - 30 * HOUR), "It answered 404."); await add("b", iso(NOW - 30 * HOUR), "It answered 404."); assert.equal(await at(0), "2 sources not coming in");
  await desk.switchOutlet(env, "a", false); await desk.removeOutlet(env, "b"); assert.equal(await at(1), "nothing new"); await desk.switchOutlet(env, "a", true); assert.equal(await at(2), "nothing new", "switched on, but not read yet");
  await run(`UPDATE outlets SET ok_at = '${iso(NOW + 3 * HOUR)}'`); assert.equal(await at(3), "1 source back"); assert.match(env.sent.at(-1).text, /Working again: Outlet a\./);
  await add("n", "", "It answered 404."); assert.equal(await at(3), "nothing new", "never worked, failing since now"); assert.equal(await at(26), "nothing new"); assert.equal(await at(27.5), "2 sources not coming in".replace("2 sources", "1 source")); assert.match(env.sent.at(-1).text, /Outlet n: It answered 404\. Last good check: never/);
});
test("off without an address, and a message that can't be sent is tried again", async () => {
  assert.equal(await alertOwner(testEnv()), "off"); assert.equal(await alertOwner(mailbox({ ALERT_TO: "" })), "off");
  const env = mailbox(), id = await entry(env), { send } = env.ALERTS; await post(env, "/api/corrections", wrong(id)); const now = Date.now() + 2 * 6e4;
  env.ALERTS.send = async () => { throw Object.assign(new Error("Onboard the domain first."), { code: "E_SENDER_DOMAIN_NOT_AVAILABLE" }); };
  await assert.rejects(alertOwner(env, { now })); assert.match((await desk.overview(env)).feeds.find((f) => f.name === "alerts").error, /E_SENDER_DOMAIN_NOT_AVAILABLE/);
  env.ALERTS.send = send; assert.equal(await alertOwner(env, { now }), "1 new report"); assert.equal((await desk.overview(env)).feeds.find((f) => f.name === "alerts").error, "");
});
