import test from "node:test";
import assert from "node:assert/strict";
import { branchOf, readFeed, shorten, toEntry } from "../src/feed.js";
import { usedAI } from "../src/ai.js";
import { firstEntries, publish } from "../src/entries.js";
import { testEnv, testFeed, record } from "./help/env.js";
import { NOW, save } from "./help/feed.js";

const rows = async (env, where = "1") => (await env.DB.prepare(`SELECT * FROM incidents WHERE ${where} ORDER BY id`).all()).results;
const run = (env, feed) => readFeed(env, { fetcher: feed.fetcher, now: NOW });
const month = async (env) => { await publish(env); return JSON.parse((await env.DATA.get("month:2026-12")) || "[]"); };

test("what may publish itself", () => {
  const why = (o) => toEntry(record(o), NOW).skip;
  assert.equal(why({}), undefined);
  assert.equal(why({ classification: { confidence: "claimed" } }), "claim only");
  assert.equal(why({ state: "withdrawn" }), "withdrawn");
  assert.equal(why({ victim: { name: "Undisclosed Spanish organization" } }), "no single named organisation");
  assert.equal(why({ victim: { name: "ScreenConnect customers" } }), "no single named organisation");
  assert.equal(why({ references: ["https://www.ransomlook.io/x", "https://news.google.com/rss/a", "http://plain.example.com/"] }), "no news link");
  assert.equal(why({ classification: { confidence: "confirmed", causes: ["ICE-503"] } }), "not an attack");
  assert.equal(why({ title: "File sent to the wrong customer", summary: "A shop sent an order file to the wrong customer." }), "not an attack");
  assert.equal(why({ title: "Example Corp: members' addresses exposed", summary: "A faulty AI-generated mailing script exposed members' email addresses to one another." }), "not an attack");
  assert.equal(why({ dates: { disclosed: "2027-02-01" } }), "no usable date");
  assert.equal(toEntry(record({ victim: { countries: [] } }), NOW).entry.country, "ZZ");
});
test("a register's notice needs an attack as its cause, and a gang's listing needs someone else's word", () => {
  const why = (summary) => toEntry(record({ title: "Example Corp: breach", summary }), NOW).skip, end = "This record is built from the regulators' registers alone and says nothing they do not.";
  assert.equal(why(`Example Corp notified the Indiana Attorney General of a breach affecting 451 people. ${end}`), "a notice that names no attack");
  assert.equal(why(`Example Corp notified the regulator of a breach. The registers give the cause as unauthorised access. ${end}`), "a notice that names no attack");
  assert.equal(why(`Example Corp notified the regulator of a breach. The registers give the cause as a hacking or IT incident. ${end}`), undefined);
  assert.equal(why("Example Corp was named on the Lynx ransomware data-leak (extortion) site on 2025-01-22."), "only on a leak site");
  assert.equal(why("Example Corp was named on the Lynx ransomware data-leak site, and the company confirmed that its systems were attacked."), undefined);
});
test("text from the feed is cleaned, and its links are checked", () => {
  const { entry } = toEntry(record({ summary: "<img src=x onerror=alert(1)> attackers got in\u202e.", references: ["javascript:alert(1)", "https://10.0.0.1/", "https://a.example.com/1?utm_source=rss", "https://a.example.com/2"] }), NOW);
  assert.ok(!entry.summary.includes("\u202e")); assert.deepEqual(entry.sources.map((s) => s.url), ["https://a.example.com/1"]);
});
test("groups: claimed unless an authority or security firm named them", () => {
  const as = (basis) => toEntry(record({ actors: [{ name: "Some Group", attribution: { basis } }] }), NOW).entry.groupStatus;
  assert.deepEqual([as("self-claimed"), as(null), as("press-report"), as("vendor-report"), as("government-attribution")], ["claimed", "claimed", "claimed", "confirmed", "confirmed"]);
});
test("AI counts only when it was used in the attack", () => {
  for (const s of ["DoorDash: attackers using AI tools take user contact details", "The chief executive said the attack was AI-assisted.", "The agency suspects the attacker used AI but has not said how.", "Traces point to an offensive AI system.", "Officials suspect AI was used."]) assert.ok(usedAI(s), s);
  for (const s of ["AI music platform Suno breach exposes 55 million accounts", "Uber discloses breach after AI vendor Fireworks AI was compromised", "It says the incident is unrelated to the AI-assisted attack on the permit system.", "Attackers abused a flaw in Meta's AI-assisted recovery tool", "There is no evidence that AI was used.", "Internal code copied via a poisoned AI library"]) assert.ok(!usedAI(s), s);
});
test("long text is cut at the end of a sentence", () => {
  const s = "The U.S. company said on 5 Dec. 2026 that attackers had broken into its systems and copied the data of customers. " + "It is still looking into how they got in and what else they reached. ".repeat(8);
  const out = shorten(s, 200); assert.ok(out.length <= 200 && out.endsWith("reached."), out);
});
test("adds, corrects, withdraws and brings back", async () => {
  const env = testEnv(), a = record({ victim: { name: "First Co" } }), { feed } = await save(env, [a, record({ victim: { name: "Second Co" } })]);
  assert.deepEqual((await month(env)).map((i) => i.org).sort(), ["First Co", "Second Co"]);
  feed.records.push({ ...a, summary: "First Co now says attackers copied more than it first thought." }); await run(env, feed);
  assert.match((await month(env)).find((i) => i.org === "First Co").summary, /more than it first thought/);
  feed.records.push({ ...a, state: "withdrawn" }); await run(env, feed);
  assert.deepEqual((await month(env)).map((i) => i.org), ["Second Co"]);
  feed.records.push(a); await run(env, feed); assert.equal((await month(env)).length, 2);
  feed.records.push({ ...a, classification: { ...a.classification, confidence: "claimed" } }); await run(env, feed); assert.equal((await month(env)).length, 1);
});
test("reading the same change twice does nothing", async () => {
  const env = testEnv(), a = record(), { feed } = await save(env, [a]); feed.records.push(a);
  assert.deepEqual((await run(env, feed)).tally, { same: 1 }); assert.equal((await rows(env))[0].rev, 0);
});
test("a person's take-down stays, whatever the feed sends later", async () => {
  const env = testEnv(), a = record(), { feed } = await save(env, [a]);
  await env.DB.prepare("UPDATE incidents SET gone = 'person'").run();
  feed.records.push({ ...a, summary: "Attackers got in, with new wording here." }); await run(env, feed);
  assert.equal((await rows(env, "gone = ''")).length, 0);
});
test("an attack already added by hand isn't listed twice", async () => {
  const env = testEnv(); await firstEntries(env); const before = (await rows(env)).length;
  const { tally } = await save(env, [record({ victim: { name: "DoorDash, Inc.", countries: ["US"] }, dates: { disclosed: "2026-12-04" } })]);
  assert.deepEqual(tally, { joined: 1 });
  const all = await rows(env), [mine] = all.filter((r) => r.org === "DoorDash"); assert.equal(all.length, before);
  assert.equal(mine.origin, "person"); assert.ok(mine.record); assert.ok(JSON.parse(mine.sources).some((s) => s.url === "https://news.example.com/story"));
});
test("a broken feed changes nothing and is tried again from the same place", async () => {
  const env = testEnv(), { feed } = await save(env, [record({ victim: { name: "Kept Co" } })]);
  feed.records.push(record({ victim: { name: "Later Co" } }));
  const wrong = { "503": () => new Response("", { status: 503 }), html: () => new Response("<html>"), shape: () => Response.json({ license: "CC-BY-4.0", results: [] }), licence: () => Response.json({ license: "All rights reserved", items: [], more: false }),
    huge: () => new Response("x".repeat(3_100_000)), moved: () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example.com/" } }), "no answer": () => { throw new Error("timed out"); } };
  for (const [name, broken] of Object.entries(wrong)) { feed.broken = broken; const r = await run(env, feed); assert.ok(r.error, name); assert.deepEqual((await month(env)).map((i) => i.org), ["Kept Co"], name); }
  assert.equal((await env.DB.prepare("SELECT fails FROM feeds").first()).fails, Object.keys(wrong).length);
  feed.broken = null; assert.deepEqual((await run(env, feed)).tally, { added: 1 }); assert.equal((await env.DB.prepare("SELECT fails FROM feeds").first()).fails, 0);
});
test("a page that takes down many entries at once is not believed", async () => {
  const env = testEnv(), list = Array.from({ length: 15 }, (_, n) => record({ victim: { name: `Company ${n}` } })), { feed } = await save(env, list);
  feed.records.push(...list.map((r) => ({ ...r, state: "withdrawn" })));
  assert.match((await run(env, feed)).error, /withdrew 15/); assert.equal((await month(env)).length, 15);
});
test("a long run of attacker claims is passed in one go, without looking each one up", async () => {
  const claims = Array.from({ length: 450 }, (_, n) => record({ victim: { name: `Claimed ${n}` }, classification: { confidence: "claimed" } })), env = testEnv();
  const { feed, tally, more } = await save(env, [...claims, record({ victim: { name: "Real Co" } })]);
  assert.deepEqual([tally, more, feed.asked.length], [{ "not published": 450, added: 1 }, false, 4]);
});
test("one run stays inside its number of requests and the next goes on from there", async () => {
  const env = testEnv(), { feed, more } = await save(env, Array.from({ length: 70 }, (_, n) => record({ victim: { name: `Firm ${n} Ltd` } })));
  assert.ok(more && feed.asked.length <= 45, String(feed.asked.length));
  while ((await run(env, feed)).more); assert.equal((await rows(env)).length, 70);
});
const org = (o) => ({ license: "x", ...o }), files = "https://files.example.org/main";
/** The test feed, with the files that hold each organisation's home country beside it. */
const withFiles = (feed, orgs) => async (address) => address.startsWith(files) ? (typeof orgs === "function" ? orgs() : orgs[address.split("/").pop()] ? Response.json(orgs[address.split("/").pop()]) : new Response("", { status: 404 })) : feed.fetcher(address);

test("a confirmed attack shows what the organisation said, not only the group's claim", () => {
  const filler = " The listing named " + "contracts, audits, reports and staff files, ".repeat(9) + "among others.";
  const r = record({ victim: { name: "Kenya Airways", countries: ["KE"] }, title: "Kenya Airways contains intrusion after Everest claims data theft", summary: `Kenya Airways was named on the Everest data-leak site on 10 December 2026, the group claiming 244 GB of files.${filler} The airline has not confirmed the figure. On 11 December the airline said it had detected and contained unauthorised activity at 5:28 a.m. EAT on an internal platform.` });
  const said = toEntry(r, NOW).entry.summary;
  assert.equal(said, "Kenya Airways contains intrusion after Everest claims data theft. On 11 December the airline said it had detected and contained unauthorised activity at 5:28 a.m. EAT on an internal platform.");
  const byName = { ...r, summary: r.summary.replace("2026, the group", "2026. Everest said it took 244 GB, the group"), actors: [{ name: "Everest" }] }; assert.match(toEntry(byName, NOW).entry.summary, /On 11 December the airline said/, "a gang that speaks by its name is still the gang");
  assert.match(toEntry({ ...r, classification: { ...r.classification, confidence: "reported" } }, NOW).entry.summary, /^Kenya Airways was named on the Everest/, "the label says that it isn't confirmed, so the claim may lead");
  const denied = toEntry(record({ victim: { name: "State Bank" }, title: "State Bank denies breach", classification: { confidence: "disputed" }, summary: `A forum user claimed to hold State Bank files.${filler} State Bank said it investigated and found no evidence of a breach.` }), NOW).entry;
  assert.equal(denied.status, "denied"); assert.match(denied.summary, /found no evidence of a breach\.$/);
});
test("an attack on several countries stands under the organisation's own", async () => {
  const at = async (countries, orgs, id = "ORG-51667") => { const env = testEnv({ FEED_FILES: files }), feed = testFeed([record({ victim: { id, name: "HelloFresh", countries } })]); const r = await readFeed(env, { fetcher: withFiles(feed, orgs), now: NOW }); assert.equal(r.error, undefined); return (await rows(env))[0].country; };
  const german = { "ORG-51667.json": org({ id: "ORG-51667", country: "DE" }) };
  assert.equal(await at(["CA", "FR"], german), "DE"); assert.equal(await at(["CA", "FR"], {}), "CA"); assert.equal(await at(["CA", "FR"], german, "../../x"), "CA"); assert.equal(await at(["CA"], german), "CA", "one country needs no second question");
  const many = ["NO", "FI", "NL", "DK", "CH", "BE"]; assert.equal(await at(many, { "ORG-51667.json": org({ id: "ORG-51667", country: "NO" }) }), "ZZ");
  assert.equal(await at(many, { "ORG-51667.json": org({ id: "ORG-51667", country: "NO", registry: [{ country: "SE", status: "accepted" }, { country: "FI", status: "pending" }] }) }), "SE");
  const branch = { "ORG-51667.json": org({ id: "ORG-51667", country: "TW", registry: [{ country: "US", status: "accepted" }] }) }; assert.equal(await at(["TW", "US"], branch), "TW", "a register often names a branch");
});
test("an attack on one branch stands under the branch's country", async () => {
  const jcu = (o = {}) => record({ victim: { id: "ORG-51667", name: "James Cook University", countries: ["SG", "AU"] }, title: "James Cook University: Singapore students' data accessed in cyberattack", ...o });
  assert.equal(branchOf(jcu()), "SG"); assert.equal(branchOf(jcu({ title: "James Cook University: data accessed", summary: "It said that data of students of its Singapore campus was accessed." })), "SG");
  assert.equal(branchOf(jcu({ title: "James Cook University: systems in Australia and Singapore attacked" })), "", "two countries named"); assert.equal(branchOf(jcu({ title: "James Cook University attacked", summary: "The Straits Times of Singapore reported it." })), "");
  const env = testEnv({ FEED_FILES: files }), feed = testFeed([jcu()]); await readFeed(env, { fetcher: withFiles(feed, { "ORG-51667.json": org({ id: "ORG-51667", country: "AU" }) }), now: NOW }); assert.equal((await rows(env))[0].country, "SG");
});
test("a front page gives way to a link that tells of the attack, and an entry that was taken over keeps its news", async () => {
  const env = testEnv(), front = ["https://acme.example.com/", "https://haveibeenpwned.com/PwnedWebsites"], r = record({ victim: { name: "Acme" }, references: front }), news = "https://news.example.com/acme", page = "https://haveibeenpwned.com/Breach/Acme";
  assert.deepEqual(toEntry(r, NOW).entry.sources.map((s) => s.url), front, "better than none"); assert.deepEqual(toEntry({ ...r, references: [...front, news] }, NOW).entry.sources.map((s) => s.url), [news]);
  await env.DB.prepare("INSERT INTO incidents (id, org, org_key, country, date, status, ai, grp_status, summary, sources, origin, record, changed) VALUES ('hibp-acme', 'Acme', 'acme', 'SG', '2026-12-05', 'verified', 'none', 'none', 'Acme was attacked.', ?, 'hibp', 'HIBP-Acme', '2026-12-06')").bind(JSON.stringify([{ url: news, name: "News" }, { url: page, name: "Have I Been Pwned" }])).run();
  const { feed } = await save(env, [r]), links = async () => JSON.parse((await rows(env))[0].sources).map((s) => s.url).sort(); assert.equal((await rows(env)).length, 1); assert.deepEqual(await links(), [page, news].sort());
  feed.records.push({ ...r, summary: "Acme said on 5 December 2026 that attackers copied its customer data, and gave more detail." }); await run(env, feed); assert.match((await rows(env))[0].summary, /more detail/); assert.deepEqual(await links(), [page, news].sort());
});
test("entries read by older rules are looked at once more, and nothing else happens to them", async () => {
  const env = testEnv({ FEED_FILES: files }), list = [record({ victim: { id: "ORG-51667", name: "HelloFresh", countries: ["CA", "FR"] } }), ...Array.from({ length: 60 }, (_, n) => record({ victim: { name: `Firm ${n} Ltd` } })), record({ victim: { name: "Hidden Co" } }), record({ victim: { name: "Vague Co" } })];
  const { feed } = await save(env, list), orgs = { "ORG-51667.json": { id: "ORG-51667", country: "DE" } }, go = (o = orgs) => readFeed(env, { fetcher: withFiles(feed, o), now: NOW });
  while ((await go({})).more); assert.equal((await rows(env, "org = 'HelloFresh'"))[0].country, "CA"); assert.equal((await go()).tally["looked at again"], undefined, "a new site has read everything by today's rules");
  await env.DB.prepare("DELETE FROM feeds WHERE name = 'incident-details-again'").run(); await env.DB.prepare("UPDATE incidents SET gone = 'person' WHERE org = 'Hidden Co'").run();
  feed.records.at(-1).classification.confidence = "claimed"; // the list of changes takes this one down, not the second look
  const down = await go(() => new Response("", { status: 429 })); assert.equal(down.error, undefined); assert.equal((await rows(env, "org = 'HelloFresh'"))[0].country, "CA", "no answer about the home country changes nothing");
  await env.DB.prepare("DELETE FROM feeds WHERE name = 'incident-details-again'").run(); feed.asked.length = 0;
  let runs = 0, seen = 0; for (let r; runs < 9; runs++) { r = await go(); assert.ok(feed.asked.length <= 45 * (runs + 1)); if (!Object.keys(r.tally).length) break; seen += (r.tally["looked at again"] || 0) + (r.tally.corrected || 0); }
  assert.equal(runs, 2); assert.equal(seen, 61); assert.deepEqual((await rows(env, "rev > 0")).map((r) => [r.org, r.country]), [["HelloFresh", "DE"]]);
  assert.equal((await rows(env, "gone = ''")).length, 62);
});
test("home countries stay within a run's requests, and an unanswered one is asked again", async () => {
  const env = testEnv({ FEED_FILES: files }), feed = testFeed(Array.from({ length: 50 }, (_, n) => record({ victim: { id: "ORG-51667", name: `Firm ${n} Ltd`, countries: ["CA", "FR"] } }))); let asked = 0, up = true;
  const inner = withFiles(feed, { "ORG-51667.json": org({ id: "ORG-51667", country: "DE" }) }), fetcher = async (a) => { asked++; return !up && a.startsWith(files) ? new Response("", { status: 429 }) : inner(a); };
  const go = async () => { asked = 0; const r = await readFeed(env, { fetcher, now: NOW }); assert.equal(r.error, undefined); assert.ok(asked <= 45, `${asked} requests`); return r; };
  while ((await go()).more); assert.equal((await rows(env, "country = 'DE'")).length, 50);
  await env.DB.prepare("DELETE FROM feeds WHERE name = 'incident-details-again'").run(); await env.DB.prepare("UPDATE incidents SET country = 'CA'").run();
  up = false; await go(); await go(); assert.equal((await rows(env, "country = 'CA'")).length, 50); up = true; for (let n = 0; n < 4; n++) await go(); assert.equal((await rows(env, "country = 'DE'")).length, 50);
});
test("a headline's link goes to the attack nearest in time, and stays when the feed corrects that entry", async () => {
  const env = testEnv(), coin = (id, disclosed) => record({ victim: { name: "Coinbase", countries: ["US"] }, dates: { disclosed }, references: [`https://news.example.com/${id}`, `https://other.example.org/${id}`] }), old = coin("a", "2026-12-18"), young = coin("b", "2026-12-25");
  const { feed } = await save(env, [old]), story = { url: "https://therecord.media/theft", name: "The Record", date: "2026-12-28" };
  const add = async (record, s) => env.DB.prepare("UPDATE incidents SET sources = json_insert(sources, '$[#]', json(?)) WHERE record = ?").bind(JSON.stringify(s), record).run();
  await add(old.id, story); feed.records.push(young); await run(env, feed);
  const links = async (r) => JSON.parse((await rows(env, `record = '${r.id}'`))[0].sources).map((s) => s.url);
  assert.ok(!(await links(old)).includes(story.url)); assert.ok((await links(young)).includes(story.url));
  feed.records.push({ ...young, summary: "Coinbase said that an attacker took some of its own cash, and that no customer lost anything." }); await run(env, feed);
  assert.ok((await links(young)).includes(story.url)); assert.equal((await rows(env)).length, 2);
});
