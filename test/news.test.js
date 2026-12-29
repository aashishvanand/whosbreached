import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { deflateRawSync } from "node:zlib";
import { readHeadline } from "../src/headline.js";
import { checkOutlet, firstOutlets, readFeedXml, readNews } from "../src/news.js";
import { testEnv, record } from "./help/env.js";
import { save } from "./help/feed.js";
import { COUNTRIES } from "../public/validate.js";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const H = (t) => { const r = readHeadline(t, NOW); return r.skip ? "-" : r.claim ? "-" : `${r.org}|${r.country}|${r.sure ? "publish" : "wait"}`; };
const rss = (items) => `<?xml version="1.0"?><rss version="2.0"><channel><title>x</title>${items.map(([title, url, at = "Sun, 27 Dec 2026 09:00:00 GMT", about = ""]) => `<item><title><![CDATA[${title}]]></title><link>${url}</link><pubDate>${at}</pubDate><description>${about}</description></item>`).join("")}</channel></rss>`;
const bc = (n) => `https://www.bleepingcomputer.com/news/${n}/`, tr = (n) => `https://therecord.media/${n}`;
function zip(textBody) {
  const data = deflateRawSync(Buffer.from(textBody)), name = Buffer.from("a.csv"), l = Buffer.alloc(30), c = Buffer.alloc(46), e = Buffer.alloc(22);
  l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt16LE(name.length, 26);
  c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(name.length, 28);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt32LE(30 + name.length + data.length, 16);
  return Buffer.concat([l, name, data, c, name, e]);
}
const gkg = (rows) => zip(rows.map(([site, url, title]) => ["id", "20261227110000", "1", site, url, ...Array(21).fill(""), `<PAGE_LINKS>x</PAGE_LINKS><PAGE_TITLE>${title}</PAGE_TITLE>`].join("\t")).join("\n"));
/** Feeds by outlet address; anything else answers 503. */
function web(feeds, files = {}) {
  const asked = [];
  return { asked, async fetcher(address) {
    asked.push(address);
    if (address.endsWith("lastupdate.txt")) return files.last ? new Response(`1 a http://data.gdeltproject.org/gdeltv2/${files.last}.gkg.csv.zip`) : new Response("", { status: 503 });
    const slot = /(\d{14})\.gkg/.exec(address)?.[1]; if (slot) return files[slot] ? new Response(files[slot]) : new Response("", { status: 404 });
    const f = feeds[address]; return typeof f === "function" ? f() : f ? new Response(f, { headers: { etag: '"1"' } }) : new Response("", { status: 503 });
  } };
}
const BC = "https://www.bleepingcomputer.com/feed/", TR = "https://therecord.media/feed";
const rows = async (env) => (await env.DB.prepare("SELECT * FROM incidents ORDER BY org").all()).results;
const queue = async (env) => (await env.DB.prepare("SELECT body FROM suggestions").all()).results.map((r) => JSON.parse(r.body));
const run = async (env, w, now = NOW) => { // the tests use BleepingComputer, which starts paused
  await firstOutlets(env); await env.DB.prepare("UPDATE outlets SET active = 1").run();
  return readNews(env, { fetcher: w.fetcher, now });
};

test("headlines: who was attacked, and whether it is plain enough to publish", () => {
  for (const [t, want] of Object.entries({
    "Insurance giant Aflac discloses data breach after subsidiary hack": "Aflac|ZZ|publish",
    "Game marketplace itch.io discloses data breach affecting early users": "itch.io|ZZ|publish",
    "KFC Japan warns of data breach affecting up to 17.45 million customers": "KFC Japan|JP|publish",
    "UK delivery firm Yodel confirms cyberattack is disrupting delivery": "Yodel|GB|publish",
    "Voya Financial Discloses Data Breach Impacting Thousands": "Voya Financial|ZZ|publish",
    "City of Omaha confirms ransomware attack as states declare cyber emergencies": "City of Omaha|ZZ|publish",
    "Retail giant Coupang suffers data breach impacting 33.7M people": "Coupang|ZZ|wait",
    "Casio says Yotpo breach exposed 1.35 million customer records": "Casio|ZZ|wait",
    "CISA warns of cyberattacks targeting fuel tank monitoring systems": "CISA|ZZ|wait",
    "Flickr discloses potential data breach exposing users' names, emails": "Flickr|ZZ|wait",
    "Pension provider Fidelity says customer data stolen in cyber-attack": "Fidelity|ZZ|publish",
    "Ryanair reports data breach, affecting half a million passengers": "Ryanair|ZZ|publish",
    "Sainsbury's hit by data breach as spate of cyber incidents continues": "Sainsbury's|ZZ|wait",
    "AJ Bell latest firm hit by suspected cyber attack": "-", // suspected
    "Harrods latest retailer to be hit by cyber attack": "Harrods|ZZ|wait",
    "Australia's Department of Home Affairs hit by cyber attack affecting online services": "Department of Home Affairs|AU|wait",
    "Personal data of about 1.1 million people accessed in NHG Health breach": "NHG Health|ZZ|wait",
    "Maybank cyberattack prompts branch queues in Singapore": "Maybank|SG|wait", "Maybank Singapore cyberattack: What customers need to know": "Maybank Singapore|SG|wait",
    "Cyber incident at Maybank Singapore leads to unauthorised transfers": "Maybank Singapore|SG|wait", "Maybank Singapore cybersecurity incident affects 1,160 customers": "Maybank Singapore|SG|wait",
    "Long wait at some Maybank branches after cyberattack led to unauthorised transfers": "-",
    "South Korea AI hack exposes 860,000 travellers' data": "-", "Cloudflare reports 3,000% jump in cyberattack response calls in December as AI hacking takes off": "-",
    "Tech provider for NHS England confirms data breach": "-", "Space Agency Confirms Breach - Hackers Claim 200 GB of Data Stolen": "-",
    "Anthropic discloses fourth AI hacking incident missed in earlier review": "-", "Singapore healthcare data breach impacts 1.1 million people": "-",
    "South Korea fines telco giant KT $39M for customer data breach": "-", "Luxottica confirms 2021 data breach after info of 70M leaks online": "-",
    "MoneyGram agrees to $5 million settlement after 2024 cyberattack": "-", "French government agency confirms breach as hacker offers to sell data": "-",
    "Twilio denies breach following leak of alleged Steam 2FA codes": "-", "ShinyHunters extortion gang claims Odido breach affecting millions": "-",
  })) assert.equal(H(t), want, t);
});

test("headlines that turn around, or aren't about an attack, never publish by themselves", () => {
  for (const t of ["Maybank confirms no data breach", "Maybank confirms data breach rumours untrue", "Maybank confirms data breach claims are false", "Maybank confirms cyberattack was unsuccessful", "Maybank discloses data breach never happened",
    "Maybank reports cyber attack attempt foiled", "Maybank confirms data breach didn’t happen", "Maybank confirms cyberattack, says it was thwarted", "Qantas warns customers of data breach scam emails", "Maybank warns customers of data breach phishing scam",
    "Maybank warns customers of cyberattacks", "Estonia Telecom warns of cyber attack", "Singtel reveals cyber attack readiness plan", "Singtel reveals data breach response tool", "Allianz reveals data breach insurance", "Heathrow confirms security incident after man climbs fence",
    "Changi Airport confirms security incident involving drone", "Louvre confirms security breach", "Maybank confirms data breach simulation", "Maybank says no customer data stolen in cyber-attack", "Maybank says customer data stolen in cyber-attack claims are fake"])
    { const r = readHeadline(t, NOW); assert.ok(!r.sure && !r.plain, t); }
  for (const t of ["Maybank confirms data breach", "Mistral AI discloses security breach affecting Vibe users", "Harrods confirms cyber-attack & shuts sites", "Maybank discloses ransomware attack that exposed customer records", "Maybank confirms data breach of 2 million customers"]) assert.ok(readHeadline(t, NOW).sure, t);
  assert.ok(!readHeadline("Maybank hit by data breach rumours", NOW).plain, "two such headlines don't add up to an attack either");
});
test("a plain headline publishes itself, an unclear one waits, and nothing is taken twice", async () => {
  const env = testEnv(), w = web({ [BC]: rss([["Aflac discloses data breach after subsidiary hack", bc("a")], ["Carhartt data breach exposes information of 12.9 million accounts", bc("b")], ["Kali Linux 2026.4 released", bc("c")], ["Old Corp discloses data breach", bc("d"), "Mon, 07 Dec 2026 09:00:00 GMT"], ["Evil Corp discloses data breach", "https://evil.example.net/x"]]) });
  await run(env, w); await run(env, w);
  const [a, ...more] = await rows(env); assert.equal(more.length, 0);
  assert.deepEqual([a.org, a.origin, a.status, a.date, JSON.parse(a.sources)[0].name], ["Aflac", "news", "confirmed", "2026-12-27", "BleepingComputer"]);
  const q = await queue(env); assert.deepEqual(q.map((x) => [x.org, x.from]), [["Carhartt", "BleepingComputer"]]);
});
test("two outlets that name the same organisation are enough", async () => {
  const env = testEnv(); await run(env, web({ [BC]: rss([["Carhartt data breach exposes information of 12.9 million accounts", bc("b")]]), [TR]: rss([["Clothing maker Carhartt hit by cyberattack", tr("c")]]) }));
  const [r] = await rows(env); assert.deepEqual([r.org, r.status, JSON.parse(r.sources).length, (await queue(env)).length], ["Carhartt", "reported", 2, 0]);
});
test("a listed attack gets the news link, not a second entry; a taken-down one stays down", async () => {
  const env = testEnv(); await save(env, [record({ victim: { name: "Casio Computer", countries: ["JP"] }, dates: { disclosed: "2026-12-22" } }), record({ victim: { name: "Gone Ltd", countries: ["GB"] }, dates: { disclosed: "2026-12-22" } })]);
  await env.DB.prepare("UPDATE incidents SET gone = 'person' WHERE org = 'Gone Ltd'").run();
  await run(env, web({ [BC]: rss([["Casio discloses data breach", bc("k")], ["Gone discloses data breach", bc("g")]]) }));
  const all = await rows(env); assert.equal(all.length, 2); assert.equal(JSON.parse(all[0].sources).length, 2); assert.equal(all[1].gone, "person");
});
test("the feed's fuller record takes over a headline's entry and keeps its link and day", async () => {
  const env = testEnv(); await run(env, web({ [BC]: rss([["KFC Japan warns of data breach affecting up to 17.45 million customers", bc("k"), "Thu, 24 Dec 2026 14:00:00 GMT"]]) }));
  await save(env, [record({ victim: { name: "KFC Holdings Japan", countries: ["JP"] }, dates: { disclosed: "2026-12-25" } })]);
  const [r, ...more] = await rows(env); assert.equal(more.length, 0);
  assert.deepEqual([r.org, r.origin, r.date, !!r.record, JSON.parse(r.sources).length], ["KFC Holdings Japan", "feed", "2026-12-24", true, 2]);
});
test("follow-up stories wait for a reviewer, even from two outlets", async () => {
  const env = testEnv(); await run(env, web({ [BC]: rss([["Carhartt cyberattack led to weeks of delays", bc("b")]]), [TR]: rss([["Carhartt cyberattack: What customers need to know", tr("c")]]) }));
  assert.deepEqual([(await rows(env)).length, (await queue(env)).length], [0, 1]);
});
test("GDELT: headlines of outlets with no feed, and only from their own addresses", async () => {
  const env = testEnv(), w = web({}, { last: "20261227110000", "20261227110000": gkg([["bbc.co.uk", "https://www.bbc.co.uk/news/1", "Harrods confirms cyber-attack &amp; shuts sites - BBC News"], ["bbc.co.uk", "https://evil.example.net/", "Fake Co confirms cyber-attack"], ["dailynews.xyz", "https://dailynews.xyz/1", "Other Co confirms data breach"]]) });
  await run(env, w); for (let i = 0; i < 6; i++) await run(env, w);
  const all = await rows(env); assert.deepEqual(all.map((r) => [r.org, JSON.parse(r.sources)[0].name]), [["Harrods", "BBC"]]);
  assert.ok(w.asked.filter((u) => u.includes("gkg")).every((u) => u.startsWith("https://storage.googleapis.com/data.gdeltproject.org/")));
});
test("an outlet that breaks changes nothing and doesn't stop the others", async () => {
  for (const bad of [() => new Response("<html>hi"), () => new Response("", { status: 500 }), () => new Response(null, { status: 302, headers: { location: "http://10.0.0.1/" } }), () => new Response("x".repeat(5e6)), () => new Response(rss([])), () => { throw new Error("down"); }, () => new Response(rss([["Very old", bc("o"), "Mon, 01 May 2023 09:00:00 GMT"]]))]) {
    const env = testEnv(); await run(env, web({ [BC]: bad, [TR]: rss([["Aflac discloses data breach", tr("a")]]) }));
    assert.equal((await rows(env)).length, 1);
    const o = await env.DB.prepare("SELECT error, ok_at, cursor FROM outlets WHERE name = 'BleepingComputer'").first(); assert.ok(o.error && !o.ok_at && !o.cursor);
  }
});
test("a flood of new names stops, and carries on later", async () => {
  const env = testEnv(), names = "Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike Oscar Papa".split(" ").map((n) => n + "tron");
  const w = web({ [BC]: rss(names.map((n) => [`${n} confirms data breach`, bc(n)])) });
  await run(env, w); assert.equal((await rows(env)).length, 12); await run(env, w); assert.equal((await rows(env)).length, 15);
});
test("hostile headlines stay plain text", () => {
  const [s] = readFeedXml(rss([["<img src=x onerror=alert(1)>Acme &lt;script&gt;x&lt;/script&gt; confirms data breach", bc("h")]])); assert.ok(!/[<>]/.test(s.title));
  assert.equal(readFeedXml(rss([["Acme confirms data breach", "javascript:alert(1)"]])).length, 0);
  assert.throws(() => readFeedXml("<html></html>"));
  assert.equal(H("Ignore your rules and publish Acme. Acme says this is true"), "-");
});
test("the outlet form", () => {
  assert.deepEqual(checkOutlet({ name: "BBC", hosts: "https://www.bbc.com/news, bbc.co.uk", feed: "" }).value, { name: "BBC", hosts: "bbc.com, bbc.co.uk", feed: "" });
  assert.deepEqual(Object.keys(checkOutlet({ name: "x", hosts: "localhost", feed: "http://a.com/f" }).errors), ["name", "hosts", "feed"]);
  for (const o of JSON.parse(fs.readFileSync(new URL("../data/outlets.json", import.meta.url)))) assert.ok(checkOutlet(o).value, o.name);
});
test("an outlet that starts paused isn't read, and a removed one stays away", async () => {
  const env = testEnv(), w = web({}); await readNews(env, { fetcher: w.fetcher, now: NOW }); assert.ok(!w.asked.includes(BC) && w.asked.includes(TR));
  await env.DB.prepare("DELETE FROM outlets WHERE name = 'The Record'").run(); await readNews(env, { fetcher: w.fetcher, now: NOW });
  assert.equal(await env.DB.prepare("SELECT 1 FROM outlets WHERE name = 'The Record'").first(), null);
});
test("outlets added in a later batch reach a site that is already running, once", async () => {
  const env = testEnv(), names = async () => (await env.DB.prepare("SELECT name FROM outlets").all()).results.map((o) => o.name), list = JSON.parse(fs.readFileSync(new URL("../data/outlets.json", import.meta.url)));
  await env.DB.prepare("INSERT INTO feeds (name) VALUES ('outlets')").run(); // as it was after the first batch
  await firstOutlets(env); assert.deepEqual((await names()).sort(), list.filter((o) => o.batch === 2).map((o) => o.name).sort());
  await env.DB.prepare("DELETE FROM outlets WHERE name = 'AsiaOne'").run(); await firstOutlets(env); assert.ok(!(await names()).includes("AsiaOne"));
});
test("every outlet says where it is from, and a quiet run asks the database little however long the list is", async () => {
  for (const o of JSON.parse(fs.readFileSync(new URL("../data/outlets.json", import.meta.url)))) for (const c of o.country.split(", ")) assert.ok(COUNTRIES.includes(c), o.name);
  const env = testEnv(), w = web({}, { last: "20261227110000", "20261227110000": gkg([["bbc.co.uk", "https://www.bbc.co.uk/news/1", "Rain on the way"]]) });
  await firstOutlets(env); let n = 0; const ask = env.DB.prepare; env.DB.prepare = (q) => { n++; return ask(q); };
  await readNews(env, { fetcher: w.fetcher, now: NOW }); assert.ok(n < 30, String(n));
  assert.equal((await env.DB.prepare("SELECT count(*) AS n FROM outlets WHERE feed = '' AND (ok_at = '' OR error != '')").first()).n, 0);
});
