import test from "node:test";
import assert from "node:assert/strict";
import NOTICES from "../data/notices.json" with { type: "json" };
import { readNotices, toEntry } from "../src/notices.js";
import { publish } from "../src/entries.js";
import { readFilters, search } from "../src/read.js";
import { save, NOW } from "./help/feed.js";
import { record, testEnv } from "./help/env.js";

const notice = (o = {}) => ({ record: "HHS-2026-12-05-acme-health", org: "Acme Health", from: "HHS", people: 1234567, date: "2026-12-05", ...o });
const rows = async (env) => (await env.DB.prepare("SELECT * FROM incidents ORDER BY id").all()).results;

test("a notice says what its register says, and no more", () => {
  const v = toEntry(notice({ vendor: true, also: [{ from: "WA", link: "https://data.wa.gov/resource/sb4j-ca4h.json?id=7" }] }), NOW);
  assert.equal(v.summary, "Acme Health reported a hacking or IT incident to the US health department. It affected 1,234,567 people, the register says. A company that handles data for it was involved.");
  assert.deepEqual([v.status, v.country, v.sources.length, v.sources[1].name], ["confirmed", "US", 2, "Washington State Attorney General"]);
  assert.match(toEntry(notice({ from: "WA", ransom: true }), NOW).summary, /a ransomware attack to the Washington State Attorney General\. It affected 1,234,567 people in Washington State/);
});
test("every notice in the file passes our checks, once", () => {
  assert.ok(NOTICES.length > 500); assert.equal(new Set(NOTICES.map((n) => n.record.toLowerCase())).size, NOTICES.length);
  for (const n of NOTICES) { toEntry(n, NOW); assert.ok(n.people >= 1e5, n.record); assert.match(n.record, /^(HHS|WA|HI)-[\w-]+$/); }
});
test("the file goes in once, with few questions, and shows on the site", async () => {
  const env = testEnv(); let asked = 0; const p = env.DB.prepare; env.DB.prepare = (s) => { asked++; return p(s); };
  assert.equal((await readNotices(env, { now: NOW })).tally.added, NOTICES.length);
  assert.ok(asked < 12, String(asked)); assert.equal(await readNotices(env, { now: NOW }), "in already");
  assert.deepEqual((await readNotices(env, { now: NOW, batch: "2" })).tally, { added: 0, joined: 0, "listed already": NOTICES.length });
  await publish(env); const found = await search(env, readFilters({ from: "2024-07-01", to: "2024-07-31", q: "change healthcare" }).value);
  assert.equal(found.total, 1); assert.equal(found.attacks[0].credit, null);
});
test("an attack that is listed gets the link, a take-down stays, and the feed takes a notice over", async () => {
  const feed = record({ victim: { name: "Acme Health", countries: ["US"] } }), list = [notice()];
  const a = testEnv(); await save(a, [feed]); assert.equal((await readNotices(a, { list, now: NOW })).tally.joined, 1);
  let [r, ...more] = await rows(a); assert.equal(more.length, 0); assert.match(r.sources, /ocrportal/); assert.equal(r.origin, "feed");
  const b = testEnv(); await save(b, [feed]); await b.DB.prepare("UPDATE incidents SET gone = 'person'").run(); await readNotices(b, { list, now: NOW });
  [r, ...more] = await rows(b); assert.equal(more.length, 0); assert.equal(r.gone, "person"); assert.doesNotMatch(r.sources, /ocrportal/);
  const c = testEnv(); await readNotices(c, { list, now: NOW }); await save(c, [feed]);
  [r, ...more] = await rows(c); assert.equal(more.length, 0); assert.deepEqual([r.origin, r.record], ["feed", feed.id]); assert.match(r.sources, /ocrportal/);
});
