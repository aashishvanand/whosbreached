import test from "node:test";
import assert from "node:assert/strict";
import { countryOf, readHibp, toEntry } from "../src/hibp.js";
import { tells } from "../src/feed.js";
import { publish } from "../src/entries.js";
import { creditOf, search, readFilters } from "../src/read.js";
import { save, NOW } from "./help/feed.js";
import { testEnv, record } from "./help/env.js";

const breach = (o = {}) => ({ Name: "Acme", Title: "Acme", Domain: "acme.com", BreachDate: "2026-07-01", AddedDate: "2026-12-10T08:00:00Z", Description: 'In July 2026, the shop Acme suffered <a href="https://news.example.com/acme">a data breach</a> that exposed 1M customers&#39; records.', LogoPath: "https://logos.haveibeenpwned.com/Acme.png", DisclosureUrl: null, IsVerified: true, IsFabricated: false, IsSensitive: false, IsRetired: false, IsSpamList: false, IsMalware: false, IsStealerLog: false, ...o });
const read = (env, list, more = {}) => readHibp(env, { fetcher: async () => Response.json(list), now: NOW, smallest: 1, ...more });
const rows = async (env, where = "") => (await env.DB.prepare(`SELECT * FROM incidents ${where} ORDER BY id`).all()).results;
const DAY = 864e5;

test("a breach becomes an entry on the day it was listed, with its own day, links, logo and credit", async () => {
  const { entry: e } = toEntry(breach(), NOW);
  assert.deepEqual([e.date, e.started, e.status, e.country, e.logo], ["2026-12-10", "2026-07-01", "verified", "ZZ", "https://logos.haveibeenpwned.com/Acme.png"]);
  assert.deepEqual(e.sources.map((s) => s.url), ["https://news.example.com/acme", "https://haveibeenpwned.com/Breach/Acme"]);
  assert.equal(e.summary, "In July 2026, the shop Acme suffered a data breach that exposed 1M customers' records.");
  const own = toEntry(breach({ DisclosureUrl: "https://acme.com/notice", Title: "Acme (2026)" }), NOW).entry;
  assert.equal(own.status, "confirmed"); assert.equal(own.org, "Acme"); assert.equal(own.sources[0].url, "https://acme.com/notice");
  assert.equal(creditOf({ record: "HIBP-Acme" }).url, "https://haveibeenpwned.com/Breach/Acme"); assert.equal(creditOf({}), null);
});
test("what isn't an attack on one real organisation stays out", () => {
  const why = (o) => toEntry(breach(o), NOW).skip;
  for (const o of [{ IsVerified: false }, { IsFabricated: true }]) assert.equal(why(o), "not verified");
  for (const k of ["IsSpamList", "IsMalware", "IsStealerLog"]) assert.match(why({ [k]: true }), /collection/);
  assert.equal(why({ IsRetired: true }), "retired"); assert.match(why({ Domain: "" }), /address/);
  assert.equal(why({ Description: "In May 2020, the hacking forum Acme was breached and its data published to a rival hacking forum." }), "a place for criminals");
  assert.equal(why({ Description: "In May 2020, the shop Acme suffered a data breach. It was later posted to a popular hacking forum." }), undefined);
  assert.equal(why({ Description: "In May 2020, the shop Acme left a database publicly exposed without a password." }), "not an attack");
  assert.equal(why({ Description: "In May 2020, the shop Acme left a database publicly exposed. It was stolen by hackers who asked for a ransom." }), undefined);
  assert.equal(why({ Description: "Data said to be from Acme was posted, a claim that was later proven to be false by the company." }), "said to be false");
  assert.equal(toEntry(breach({ IsSensitive: true }), NOW).entry.logo, ""); assert.equal(toEntry(breach({ LogoPath: "https://logos.haveibeenpwned.com/List.png" }), NOW).entry.logo, "");
});
test("a country only when the address or the description names one", () => {
  assert.equal(countryOf("shop.co.uk", ""), "GB"); assert.equal(countryOf("shop.com.sg", ""), "SG"); assert.equal(countryOf("shop.io", ""), "ZZ");
  assert.equal(countryOf("a.com", "In May, the Indian grocery platform A suffered a breach.", "A"), "IN"); assert.equal(countryOf("a.com", "In May, the shop Acme was breached by the Russian hacker X.", "Acme"), "ZZ");
  assert.equal(countryOf("a.com", "In May, Acme exposed donors to the Canadian convoy.", "Acme"), "ZZ");
});
test("adds everything once, waits six hours, corrects, withdraws, and respects a take-down", async () => {
  const env = testEnv(), list = [breach(), breach({ Name: "Beta", Title: "Beta", AddedDate: "2014-01-05T00:00:00Z", BreachDate: "2013-10-04" })];
  assert.equal((await read(env, list)).tally.added, 2); assert.equal(await read(env, list), "not due");
  assert.equal((await read(env, list, { now: NOW + DAY })).tally.same, 2); assert.equal((await rows(env))[0].rev, 0);
  await publish(env); assert.deepEqual(Object.keys(JSON.parse(await env.DATA.get("index")).months), ["2014-01", "2026-12"]);
  const found = await search(env, readFilters({ certainty: "verified", from: "2014-01-01", to: "2014-02-01" }).value); assert.equal(found.attacks[0].credit.name, "Have I Been Pwned");
  list[0] = breach({ Title: "Acme Shop" }); assert.equal((await read(env, list, { now: NOW + 2 * DAY })).tally.updated, 1); assert.equal((await rows(env))[0].org, "Acme Shop");
  assert.equal((await read(env, [list[0]], { now: NOW + 3 * DAY })).tally.removed, 1); assert.equal((await rows(env, "WHERE gone = ''")).length, 1);
  assert.equal((await read(env, list, { now: NOW + 4 * DAY })).tally.updated, 1); assert.equal((await rows(env, "WHERE gone = ''")).length, 2, "one that comes back shows again");
  await env.DB.prepare("UPDATE incidents SET gone = 'person'").run(); await read(env, [breach({ Title: "New" }), list[1]], { now: NOW + 5 * DAY }); assert.equal((await rows(env, "WHERE gone = 'person'")).length, 2);
});
test("an attack that is listed already gets the link and the logo, not a second entry, in either order", async () => {
  const feed = record({ victim: { name: "Acme", countries: ["SG"] } });
  const a = testEnv(); await save(a, [feed]); assert.equal((await read(a, [breach()])).tally.joined, 1);
  let [r, ...more] = await rows(a); assert.equal(more.length, 0); assert.match(r.sources, /haveibeenpwned\.com\/Breach\/Acme/); assert.match(r.logo, /Acme\.png$/);
  assert.equal((await read(a, [breach()], { now: NOW + DAY })).tally["listed already"], 1);
  const b = testEnv(); await read(b, [breach()]); await save(b, [feed]); [r, ...more] = await rows(b);
  assert.equal(more.length, 0); assert.deepEqual([r.origin, r.record, r.country, r.started], ["feed", feed.id, "SG", "2026-07-01"]); assert.match(r.sources, /Breach\/Acme/);
  assert.equal((await read(b, [breach()], { now: NOW + DAY })).tally["listed already"], 1); assert.equal((await rows(b)).length, 1);
  const c = testEnv(); await read(c, [breach()]); await save(c, [{ ...feed, dates: { ...feed.dates, disclosed: "2026-12-05" }, victim: { name: "Other", countries: ["SG"] } }]); assert.equal((await rows(c)).length, 2);
});
test("a broken answer or a mass withdrawal changes nothing, and is tried again after an hour", async () => {
  const env = testEnv(), list = Array.from({ length: 20 }, (_, n) => breach({ Name: "B" + n, Title: "Brand " + n })); await read(env, list); let now = NOW + DAY;
  for (const [fetcher, why] of [[async () => new Response("", { status: 503 }), /503/], [async () => Response.json([]), /less than usual/], [async () => Response.json([{ Name: "../x" }]), /shape/], [async () => Response.json(list.slice(0, 5)), /withdrew 15/]]) {
    assert.match((await read(env, list, { fetcher, now })).error, why); assert.equal(await read(env, list, { now: now + 60e3 }), "not due"); now += 36e5;
  }
  assert.equal((await rows(env, "WHERE gone = ''")).length, 20); assert.equal((await read(env, list, { now })).tally.same, 20);
});
test("the full list costs few questions to the database", async () => {
  const env = testEnv(); let n = 0; const p = env.DB.prepare; env.DB.prepare = (s) => { n++; return p(s); };
  await read(env, Array.from({ length: 1000 }, (_, i) => breach({ Name: "B" + i, Title: "Brand " + i, AddedDate: `20${10 + i % 16}-0${1 + i % 9}-05T00:00:00Z` }))); assert.equal((await rows(env)).length, 1000);
  await publish(env); assert.ok(n < 40, String(n)); const index = JSON.parse(await env.DATA.get("index")); assert.ok(Object.keys(index.months).length > 40);
  for (const m of Object.keys(index.months)) assert.equal(JSON.parse(await env.DATA.get("month:" + m)).length, index.months[m], "every month in the list is there to read");
  const put = env.DATA.put; await env.DB.prepare("INSERT INTO dirty VALUES ('2010-01')").run(); env.DATA.put = async () => { throw new Error("KV is down"); }; await assert.rejects(publish(env)); env.DATA.put = put; assert.equal(await publish(env), 1);
});
test("links say something about the attack, and older ones that don't are dropped", async () => {
  for (const u of ["https://dehashed.com/", "https://www.dehashed.com/data", "https://vigilante.pw/", "https://acme.com/", "https://discord.com/channels/1/2", "https://www.google.com/search?q=acme"]) assert.ok(!tells(u), u);
  for (const u of ["https://news.example.com/acme", "https://cloud.google.com/blog/x", "https://example.com/?p=12"]) assert.ok(tells(u), u);
  const urls = (e) => e.sources.map((s) => s.url), about = (href) => `In July 2026, the shop Acme was hacked. The data was provided by <a href="${href}">somebody</a>.`;
  assert.deepEqual(urls(toEntry(breach({ Description: about("https://dehashed.com/") }), NOW).entry), ["https://haveibeenpwned.com/Breach/Acme"]);
  assert.deepEqual(urls(toEntry(breach({ Description: about("https://www.acme.com/notice"), DisclosureUrl: "https://acme.com/notice" }), NOW).entry), ["https://acme.com/notice", "https://haveibeenpwned.com/Breach/Acme"]);
  assert.equal(urls(toEntry(breach({ DisclosureUrl: "https://discord.com/channels/1/2" }), NOW).entry)[0], "https://discord.com/channels/1/2", "its own notice counts wherever it stands");
  const env = testEnv(), list = [breach({ Description: about("https://dehashed.com/") })]; await read(env, list);
  const page = { url: "https://haveibeenpwned.com/Breach/Acme", name: "Have I Been Pwned", date: null }, story = { url: "https://therecord.media/acme", name: "The Record", date: "2026-12-12" };
  await env.DB.prepare("UPDATE incidents SET sources = ?").bind(JSON.stringify([{ url: "https://dehashed.com/", name: "dehashed.com", date: null }, page, story])).run();
  assert.equal((await read(env, list, { now: NOW + DAY })).tally.updated, 1); assert.deepEqual(JSON.parse((await rows(env))[0].sources), [page, story]);
});
