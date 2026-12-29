import test from "node:test";
import assert from "node:assert/strict";
import worker, { sender } from "../src/index.js";
import { database, fill, literal } from "../scripts/d1.js";
import * as desk from "../scripts/desk.js";
import { publish } from "../src/entries.js";
import { testEnv } from "./help/env.js";

const entry = (o = {}) => ({ org: "Maybank Singapore", country: "SG", date: "2026-12-27", status: "confirmed", ai: "none", group: "", groupStatus: "none", summary: "Maybank Singapore said its systems were attacked.", sources: [{ url: "https://news.example.com/a" }], ...o });
const report = (env, id, body) => env.DB.prepare("INSERT INTO suggestions (id, body, at) VALUES (?, ?, ?)").bind(id, JSON.stringify(body), "2026-12-28T00:00:00Z").run();
const said = { org: "Maybank Singapore", country: "SG", date: "2026-12-27", news: "https://news.example.com/a", logoUrl: "https://example.com/l.png", summary: "It was attacked.", ai: false, group: "" };

test("values can't break out of a statement", () => {
  assert.equal(fill("SELECT * FROM a WHERE x = ?1 AND y = ?2 AND x = ?1 AND z != '?'", ["o'); DROP TABLE a; --", 3]), "SELECT * FROM a WHERE x = 'o''); DROP TABLE a; --' AND y = 3 AND x = 'o''); DROP TABLE a; --' AND z != '?'");
  assert.equal(fill("VALUES (?, ?)", ["is it ?1", null]), "VALUES ('is it ?1', NULL)");
  assert.throws(() => fill("VALUES (?, ?)", [1]), /missing/); assert.throws(() => literal("a\0b")); assert.throws(() => literal({})); assert.throws(() => literal(NaN));
});
test("the command writes to the live database only without --local, and in one go", async () => {
  const asked = [], run = async (a) => { asked.push(a); return JSON.stringify([{ results: [{ n: 1 }] }]); };
  assert.deepEqual(await database({ run }).prepare("SELECT ? AS n").bind(1).first(), { n: 1 }); assert.ok(asked[0].includes("--remote") && asked[0].includes("--command=SELECT 1 AS n"));
  const db = database({ run, local: true }); await db.batch([db.prepare("DELETE FROM a WHERE x = ?").bind("y"), db.prepare("DELETE FROM b")]); assert.ok(asked[1].includes("--local") && !asked[1].includes("--remote")); assert.equal(asked[1].at(-1), "--command=DELETE FROM a WHERE x = 'y';\nDELETE FROM b");
});
test("a report waits, is published once with its month marked, and shows after the next update", async () => {
  const env = testEnv(); await report(env, "r1", said); await report(env, "n-2", { ...said, org: "Other Co", from: "CNA", headline: "Other Co hit" });
  const { waiting } = await desk.overview(env); assert.deepEqual(waiting.map((w) => w.id), ["r1", "n-2"]);
  assert.equal((await desk.repeats(env, said)).length, 0);
  assert.ok((await desk.publish(env, entry({ status: "" }), { from: "r1" })).errors.status, "how sure it is must be chosen");
  assert.equal((await desk.publish(env, entry(), { from: "r1", logo: "copy:https://example.com/l.png" })).id, "r1");
  await assert.rejects(desk.publish(env, entry(), { from: "r1" })); assert.equal((await desk.repeats(env, said)).length, 1);
  await publish(env); const [shown] = JSON.parse(await env.DATA.get("month:2026-12")); assert.equal(shown.org, "Maybank Singapore"); assert.equal(shown.logo, "", "the note to the site isn't shown");
  await desk.reject(env, "n-2"); assert.equal((await desk.overview(env)).waiting.length, 0); assert.ok(await env.DB.prepare("SELECT 1 FROM suggestions WHERE id = 'n-2'").first(), "a headline is remembered");
});
test("an attack added by hand can be found and taken down for good", async () => {
  const env = testEnv(), { id } = await desk.publish(env, entry()); await env.DB.prepare("UPDATE incidents SET logo = ?").bind("/logo/" + id).run();
  const [row] = await desk.find(env, "MAYBANK"); assert.equal(row.id, id); assert.equal((await desk.find(env, "%")).length, 0);
  await publish(env); await desk.takeDown(env, row); await publish(env);
  assert.equal(await env.DATA.get("month:2026-12"), "[]"); assert.deepEqual((({ gone, logo }) => ({ gone, logo }))(await env.DB.prepare("SELECT * FROM incidents").first()), { gone: "person", logo: "drop" });
});
test("outlets: add, no doubles, pause, remove", async () => {
  const env = testEnv(); assert.ok((await desk.addOutlet(env, { name: "CNA", hosts: "channelnewsasia.com", feed: "" })).value); assert.ok((await desk.addOutlet(env, { name: "cna", hosts: "x.com", feed: "" })).errors); assert.ok((await desk.addOutlet(env, { name: "X", hosts: "nope", feed: "" })).errors);
  const [o] = await desk.outlets(env); await desk.switchOutlet(env, o.id, false); assert.equal((await desk.outlets(env))[0].active, 0); await desk.removeOutlet(env, o.id); assert.equal((await desk.outlets(env)).length, 0);
});
test("the public site has no way to review, whatever key is sent", async () => {
  const env = testEnv({ REVIEWER_KEY: "k".repeat(30) }), ctx = { waitUntil() {} }, headers = { authorization: "Bearer " + "k".repeat(30), "content-type": "application/json" };
  await desk.publish(env, entry()); const { id } = (await desk.find(env, "maybank"))[0];
  for (const [method, path] of [["GET", "/api/review"], ["POST", "/api/review/x/publish"], ["POST", "/api/review/x/reject"], ["POST", `/api/incidents/${id}/take-down`], ["POST", "/api/outlets/new/add"]]) assert.equal((await worker.fetch(new Request("https://whosbreached.com" + path, { method, headers, body: method === "POST" ? "{}" : undefined }), env, ctx)).status, 404, path);
  assert.equal((await desk.find(env, "maybank")).length, 1);
});
test("reports: a script is stopped before the database, and neither a sender nor its wider network can fill the queue", async () => {
  const ctx = { waitUntil() {} }, send = (env, ip, n, path = "/api/suggestions") => worker.fetch(new Request("https://whosbreached.com" + path, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify({ ...said, summary: `It was attacked, report ${n}.` }) }), env, ctx).then((r) => r.status);
  const many = async (env, count, ip) => { const got = {}; for (let n = 0; n < count; n++) { const s = await send(env, ip(n), n); got[s] = (got[s] || 0) + 1; } return got; };
  assert.deepEqual(await many(testEnv(), 12, () => "192.0.2.7"), { 201: 10, 429: 2 });
  const env = testEnv(); assert.deepEqual(await many(env, 40, (n) => `2001:db8:1:${n.toString(16)}::1`), { 201: 30, 429: 10 }); assert.equal(await send(env, "2001:db8:2::1", 99), 201, "another network may still report");
  const dead = { prepare() { throw new Error("the database was asked"); } };
  assert.equal(await send({ DB: dead, TURNSTILE_SECRET: "s", TURNSTILE_SITEKEY: "k" }, "192.0.2.7", 1), 403, "no token");
  assert.equal(await send({ DB: dead, REPORT_LIMIT: { limit: async ({ key }) => ({ success: key !== "192.0.2.7" }) } }, "192.0.2.7", 1), 429);
});
test("one IPv6 network counts as one sender", () => {
  const who = (ip) => sender(new Request("https://x.test", { headers: { "cf-connecting-ip": ip } }));
  assert.equal(who("2001:db8:1:2:aaaa::1"), who("2001:0db8:0001:0002:ffff:1:2:3")); assert.notEqual(who("2001:db8:1:2::1"), who("2001:db8:1:3::1")); assert.equal(who("2001:db8::1"), "2001:db8:0:0::/64"); assert.equal(who("192.0.2.7"), "192.0.2.7");
});
