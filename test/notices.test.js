import test from "node:test";
import assert from "node:assert/strict";
import NOTICES from "../data/notices.json" with { type: "json" };
import { readNotices, toEntry } from "../src/notices.js";
import { publish } from "../src/entries.js";
import { readHibp } from "../src/hibp.js";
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
test("a late notice is matched by the day of the attack, in either order, and a take-down stays", async () => {
  const late = notice({ started: "2026-06-01" });
  for (const name of ["Acme Health", "Acme Health Partners"]) {
    const feed = record({ victim: { name, countries: ["US"] }, dates: { disclosed: "2026-06-03", occurred: "2026-06-01" } });
    const a = testEnv({ FEED_FROM: "2026-01-01" }); await readNotices(a, { list: [late], now: NOW }); await a.DB.prepare("UPDATE incidents SET gone = 'person'").run(); await save(a, [feed]);
    const [r, ...more] = await rows(a); assert.equal(more.length, 0, name); assert.deepEqual([r.record, r.gone], [feed.id, "person"]);
  }
  for (const gone of ["", "person"]) { // here the notice knows one day only, and the entry was listed long after it
    const b = testEnv(); await readNotices(b, { list: [late], now: NOW }); await b.DB.prepare("UPDATE incidents SET origin = 'hibp', record = 'HIBP-Acme', sources = '[]', gone = ?").bind(gone).run();
    const { tally } = await readNotices(b, { list: [notice({ record: "HHS-2026-06-01-acme-health", date: "2026-06-01" })], now: NOW, batch: "2" });
    assert.deepEqual(tally, { added: 0, joined: gone ? 0 : 1, "listed already": gone ? 1 : 0 }); assert.equal((await rows(b)).length, 1);
  }
});
test("a register's link stays when the feed or Have I Been Pwned renews its entry", async () => {
  const wa = notice({ record: "WA-2026-12-05-acme-health", from: "WA", link: "https://data.wa.gov/resource/sb4j-ca4h.json?id=7" });
  for (const n of [notice(), wa]) {
    const a = testEnv(), feed = record({ victim: { name: "Acme Health", countries: ["US"] } }); await save(a, [feed]); await readNotices(a, { list: [n], now: NOW });
    await save(a, [feed, { ...feed, summary: "Acme Health said on 5 December 2026 that attackers had copied the records of its patients." }]);
    let [r, ...more] = await rows(a); assert.equal(more.length, 0); assert.match(r.summary, /patients/); assert.match(r.sources, /ocrportal|data\.wa\.gov/);
    const b = testEnv(), list = [{ Name: "Acme", Title: "Acme Health", Domain: "acme.com", BreachDate: "2026-12-01", AddedDate: "2026-12-10T08:00:00Z", Description: "In December 2026, the clinic Acme Health suffered a data breach.", IsVerified: true }];
    const read = (now) => readHibp(b, { fetcher: async () => Response.json(list), now, smallest: 1 });
    await read(NOW); assert.equal((await readNotices(b, { list: [n], now: NOW })).tally.joined, 1);
    assert.deepEqual((await read(NOW + 7 * 36e5)).tally, { same: 1 });
    [r, ...more] = await rows(b); assert.equal(more.length, 0); assert.match(r.sources, /ocrportal|data\.wa\.gov/);
  }
});
test("a late report in the feed finds the notice by the day of the attack, whichever came first", async () => {
  const cases = [ // the notice's day and its attack, then the feed's
    ["2020-07-01", "", "2026-12-05", "2020-07-01"], ["2026-12-05", "2026-06-01", "2026-09-01", "2026-06-01"], ["2020-07-20", "2020-07-01", "2026-12-05", "2020-07-03"]];
  for (const [date, started, disclosed, occurred] of cases) for (const name of ["Acme Health", "Acme Health Partners"]) for (const gone of ["", "person"]) for (const first of ["notice", "feed"]) {
    const env = testEnv({ FEED_FROM: "2026-01-01" }), feed = record({ victim: { name, countries: ["US"] }, dates: { disclosed, occurred } }), what = [date, name, gone, first].join();
    const steps = [() => readNotices(env, { list: [notice({ date, started })], now: NOW }), () => save(env, [feed])]; if (first === "feed") steps.reverse();
    await steps[0](); await env.DB.prepare("UPDATE incidents SET gone = ?").bind(gone).run(); await steps[1]();
    const [r, ...more] = await rows(env); assert.equal(more.length, 0, what); assert.deepEqual([r.record, r.gone], [feed.id, gone], what);
  }
  const env = testEnv({ FEED_FROM: "2026-01-01" }); await readNotices(env, { list: [notice({ date: "2026-06-10", started: "2025-11-01" })], now: NOW }); // an older attack, only told about then
  await save(env, [record({ victim: { name: "Acme Health", countries: ["US"] }, dates: { disclosed: "2026-12-05", occurred: "2026-06-05" } })]); assert.equal((await rows(env)).length, 2);
});
test("a register's link stays also when the entry had the same address before", async () => {
  const url = "https://ocrportal.hhs.gov/ocr/breach/breach_report.jsf", names = async (env) => JSON.parse((await rows(env))[0].sources).filter((s) => s.url === url).map((s) => s.name);
  const a = testEnv(), feed = record({ victim: { name: "Acme Health", countries: ["US"] }, references: ["https://news.example.com/story", url] }); await save(a, [feed]);
  assert.deepEqual(await names(a), ["ocrportal.hhs.gov"]); await readNotices(a, { list: [notice()], now: NOW }); assert.deepEqual(await names(a), ["US health department (HHS)"]);
  await save(a, [feed, { ...feed, references: ["https://news.example.com/story"] }]); assert.deepEqual(await names(a), ["US health department (HHS)"]);
  const b = testEnv(), breach = (own) => [{ Name: "Acme", Title: "Acme Health", Domain: "acme.com", BreachDate: "2026-12-01", AddedDate: "2026-12-10T08:00:00Z", Description: "In December 2026, the clinic Acme Health suffered a data breach.", DisclosureUrl: own, IsVerified: true }];
  const read = (own, now) => readHibp(b, { fetcher: async () => Response.json(breach(own)), now, smallest: 1 });
  await read(url, NOW); await readNotices(b, { list: [notice()], now: NOW }); await read(url, NOW + 7 * 36e5); await read(null, NOW + 14 * 36e5); assert.deepEqual(await names(b), ["US health department (HHS)"]);
});
