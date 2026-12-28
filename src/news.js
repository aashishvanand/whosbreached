// Reads the headlines of the outlets on the trusted list. Only the headline, the day and the link are used: no
// article text is stored or shown, and nothing in a headline is ever run, followed or passed to an AI model.
import { COUNTRIES, day, latestDay, normalOrg, publicUrl, text } from "../public/validate.js";
import { usedAI } from "./ai.js";
import { add, alike, closest, markDirty, near, nearlySame, sameAttack } from "./entries.js";
import { readHeadline } from "./headline.js";
import OUTLETS from "../data/outlets.json" with { type: "json" };

const GDELT = "https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/"; // GDELT's own store, over https
const FRESH = 3 * 864e5, KEEP = 21 * 864e5, MOST = 12; // most new entries that one run may make from headlines
const iso = (n) => new Date(n).toISOString();
const hash = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].slice(0, 10).map((b) => b.toString(16).padStart(2, "0")).join("");
export const hostsOf = (o) => o.hosts.split(",").map((h) => h.trim()).filter(Boolean);
const from = (url, o) => { const h = new URL(url).hostname; return hostsOf(o).some((x) => h === x || h.endsWith("." + x)); };

/** Checks an outlet as the reviewer typed it. */
export function checkOutlet(i) {
  const errors = {}, name = text(i?.name, 60), given = text(i?.hosts, 200).toLowerCase(), feed = text(i?.feed, 400);
  const hosts = given.split(/[\s,]+/).filter(Boolean).map((h) => h.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, ""));
  if (name.length < 2) errors.name = "Enter the outlet's name.";
  if (!hosts.length || hosts.length > 5 || hosts.some((h) => !publicUrl(`https://${h}/`))) errors.hosts = "Enter the outlet's web address, such as bbc.com.";
  if (feed && !publicUrl(feed)) errors.feed = "Paste the full address of its news feed, starting with https://, or leave this empty.";
  return Object.keys(errors).length ? { errors } : { value: { name, hosts: hosts.join(", "), feed: feed && publicUrl(feed) } };
}
export async function firstOutlets(env) {
  // Each batch goes in once, so an outlet that a reviewer removed stays away.
  const state = await env.DB.prepare("SELECT cursor FROM feeds WHERE name = 'outlets'").first(), done = state ? +state.cursor || 1 : 0;
  const fresh = OUTLETS.filter((o) => (o.batch || 1) > done); if (!fresh.length) return;
  const known = new Set((await env.DB.prepare("SELECT lower(name) AS name FROM outlets").all()).results.map((o) => o.name));
  await env.DB.batch([...await Promise.all(fresh.filter((o) => !known.has(o.name.toLowerCase())).map(async (o) => env.DB.prepare("INSERT OR IGNORE INTO outlets (id, name, hosts, feed, active) VALUES (?, ?, ?, ?, ?)").bind(await hash(o.name), o.name, o.hosts, o.feed, o.paused ? 0 : 1))), env.DB.prepare("INSERT INTO feeds (name, cursor) VALUES ('outlets', ?1) ON CONFLICT (name) DO UPDATE SET cursor = ?1").bind(String(Math.max(...fresh.map((o) => o.batch || 1))))]);
}

// ---- Reading ----
const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };
const decode = (s) => s.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,8}));/gi, (all, d, x, n) => { if (n) return ENTITY[n.toLowerCase()] ?? all; const c = d ? +d : parseInt(x, 16); return c > 31 && c < 0x110000 && !(c >= 0xd800 && c < 0xe000) ? String.fromCodePoint(c) : " "; });
const plain = (s, max) => text(decode(decode(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")).replace(/<[^>]{0,2000}>/g, " ")), max);

/** The stories in an RSS or Atom feed: title, link, day and the feed's own short description. */
export function readFeedXml(xml) {
  if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(xml.slice(0, 5000))) throw new Error("This address isn't a news feed.");
  const out = [];
  for (const block of xml.split(/<(?:item|entry)[\s>]/i).slice(1, 151)) {
    const tag = (n) => new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, "i").exec(block)?.[1] || "";
    const link = plain(tag("link"), 600) || decode(/<link\b[^>]*\bhref=["']([^"']+)["']/i.exec(block)?.[1] || "");
    const at = Date.parse(plain(tag("pubDate") || tag("published") || tag("updated") || tag("dc:date"), 60));
    const title = plain(tag("title"), 300), url = publicUrl(link);
    if (title && url && !Number.isNaN(at)) out.push({ title, url, at, about: plain(tag("description") || tag("summary"), 600) });
  }
  return out;
}

async function get(fetcher, url, env, headers = {}, max = 4e6) {
  let at = url;
  for (let hop = 0; hop < 3; hop++) { // feeds often move; each hop is checked like the first address
    let res; try { res = await fetcher(at, { redirect: "manual", signal: AbortSignal.timeout(15_000), headers: { "user-agent": env.AGENT, ...headers } }); } catch { throw new Error("It can't be reached."); }
    if (res.status >= 301 && res.status <= 308 && res.status !== 304) { at = publicUrl(new URL(res.headers.get("location") || "", at).href); if (!at) throw new Error("It sent us to an unsafe address."); continue; }
    if (res.status === 304) return null;
    if (!res.ok) throw new Error(`It answered ${res.status}.`);
    if (+res.headers.get("content-length") > max) throw new Error("It sent far more than usual.");
    const reader = res.body.getReader(), chunks = []; let size = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > max) { await reader.cancel(); throw new Error("It sent far more than usual."); } chunks.push(value); }
    const all = new Uint8Array(size); let o = 0; for (const c of chunks) { all.set(c, o); o += c.byteLength; }
    return { bytes: all, body: () => new TextDecoder().decode(all), etag: res.headers.get("etag") || "" };
  }
  throw new Error("It kept sending us on.");
}

/** Goes through the one file inside a zip, line by line, without holding all of it. */
async function eachLine(zip, work) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22; while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("GDELT's file is damaged.");
  const dir = v.getUint32(end + 16, true);
  if (v.getUint32(dir, true) !== 0x02014b50 || v.getUint16(dir + 10, true) !== 8) throw new Error("GDELT's file is damaged.");
  const size = v.getUint32(dir + 20, true), head = v.getUint32(dir + 42, true), start = head + 30 + v.getUint16(head + 26, true) + v.getUint16(head + 28, true);
  const reader = new Response(zip.subarray(start, start + size)).body.pipeThrough(new DecompressionStream("deflate-raw")).getReader(), dec = new TextDecoder();
  let rest = "", total = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    if ((total += value.byteLength) > 200e6) { await reader.cancel(); throw new Error("GDELT's file is far bigger than usual."); }
    const lines = (rest + dec.decode(value, { stream: true })).split("\n"); rest = lines.pop();
    for (const l of lines) work(l);
  }
  if (rest) work(rest);
}

const stamp = (s) => Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
const unstamp = (n) => iso(n).replace(/\D/g, "").slice(0, 14);
/** Headlines from GDELT's quarter-hour files, for the outlets that have no feed of their own. */
async function readGdelt(env, outlets, fetcher, now) {
  const list = (await get(fetcher, GDELT + "lastupdate.txt", env)).body(), last = /\/(\d{14})\.gkg\.csv\.zip/.exec(list)?.[1];
  if (!last || Math.abs(stamp(last) - now) > 2 * 864e5) throw new Error("GDELT's index hasn't moved for days.");
  const cursor = outlets.map((o) => o.cursor).filter((c) => /^\d{14}$/.test(c)).sort()[0];
  let t = Math.max(cursor ? stamp(cursor) + 9e5 : 0, stamp(last) - 23 * 9e5); // at most six hours back
  const byHost = new Map(outlets.flatMap((o) => hostsOf(o).map((h) => [h, o])));
  const whose = (site) => { for (let s = site; s.includes("."); s = s.slice(s.indexOf(".") + 1)) if (byHost.has(s)) return byHost.get(s); };
  const found = new Map(outlets.map((o) => [o.id, []])); let read = 0, done = cursor || "";
  for (; t <= stamp(last) && read < 4; t += 9e5, read++) {
    let file; try { file = await get(fetcher, `${GDELT}${unstamp(t)}.gkg.csv.zip`, env, {}, 25e6); } catch (e) { if (!/404/.test(e.message)) throw e; done = unstamp(t); continue; } // now and then one is missing
    await eachLine(file.bytes, (line) => {
      const a = line.indexOf("\t"), b = line.indexOf("\t", a + 1), c = line.indexOf("\t", b + 1), d = line.indexOf("\t", c + 1), e = line.indexOf("\t", d + 1);
      if (e < 0) return;
      const site = line.slice(c + 1, d); if (site.length > 60) return;
      const o = whose(site); if (!o) return;
      const url = publicUrl(line.slice(d + 1, e).replace(/^http:/, "https:")), title = plain(/<PAGE_TITLE>([\s\S]*?)<\/PAGE_TITLE>/.exec(line)?.[1] || "", 300);
      if (url && title && from(url, o)) found.get(o.id).push({ title, url, at: stamp(line.slice(a + 1, b)), about: "" });
    });
    done = unstamp(t);
  }
  return { found, cursor: done };
}

// ---- Deciding ----
const say = { confirmed: (org, o) => `${org} has confirmed that it was attacked, ${o} reports.`, reported: (org, o) => `${org} was hit by a cyber attack or data breach, ${o} reports.` };
const words = (s) => s.toLowerCase().replace(/&/g, "and").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
async function link(env, row, story, o, now) {
  const sources = JSON.parse(row.sources);
  if (row.gone || sources.length >= 5 || sources.some((s) => from(s.url, o))) return "already listed";
  sources.push({ url: story.url, name: o.name, date: day(iso(story.at).slice(0, 10), latestDay(now)) });
  await env.DB.batch([env.DB.prepare("UPDATE incidents SET sources = ?, rev = rev + 1, changed = ? WHERE id = ? AND rev = ?").bind(JSON.stringify(sources), iso(now), row.id, row.rev), ...markDirty(env, row.date)]);
  return "link added";
}

/** What to do with one story. Publishes, adds its link to an entry that is there, keeps it for the reviewer, or leaves it. */
async function take(env, story, o, waiting, room, now) {
  const r = readHeadline(story.title, now);
  if (r.skip || r.claim) return r.skip ? "not a clear attack" : "claim only";
  if (story.about && !words(story.about).includes(words(r.org))) r.sure = r.plain = false; // the feed's own text should name them too
  const date = day(iso(story.at).slice(0, 10), latestDay(now)); if (!date) return "no usable date";
  const known = r.country === "ZZ" ? await env.DB.prepare("SELECT country FROM incidents WHERE org_key = ? AND country != 'ZZ' GROUP BY country LIMIT 2").bind(normalOrg(r.org)).all() : null;
  if (known?.results.length === 1 && COUNTRIES.includes(known.results[0].country)) r.country = known.results[0].country;

  const same = [...await sameAttack(env, r.org, r.country, date), ...await nearlySame(env, r.org, r.country, date)];
  if (same.length) { // the attack nearest in time gets the link, unless one of them has it; one that was taken down stays down
    if (same.some((x) => JSON.parse(x.sources).some((s) => s.url === story.url))) return "already listed";
    const live = same.filter((x) => !x.gone); return link(env, closest(live.length ? live : same, date), story, o, now);
  }
  const held = waiting.filter((w) => alike(w.org, r.org) && near(w.date, date));
  if (held.some((w) => w.no)) return "turned down before";
  const other = held.find((w) => w.outlet !== o.id), ai = r.ai || usedAI(story.title, story.about) ? "claimed" : "none";
  const agree = r.plain && other?.plain && normalOrg(other.org) === normalOrg(r.org);
  if (r.sure || agree) {
    if (room.left-- <= 0) throw new Error("Too many new attacks at once from headlines. They wait for the next run.");
    const status = r.sure ? "confirmed" : "reported", source = (s, name) => ({ url: s.url, name, date: day(iso(s.at).slice(0, 10), latestDay(now)) });
    const v = { org: r.org, country: r.country, date: other && other.date < date ? other.date : date, started: "", startedKind: "", status, ai, group: "", groupStatus: "none", summary: say[status](r.org, o.name), sources: [source(story, o.name), ...(other ? [{ url: other.news, name: other.from, date: other.date }] : [])] };
    await env.DB.batch([...add(env, "n-" + await hash(story.url), v, { origin: "news", now }), ...held.map((w) => env.DB.prepare("DELETE FROM suggestions WHERE id = ?").bind(w.id))]);
    for (const w of held) waiting.splice(waiting.indexOf(w), 1);
    return "published";
  }
  if (held.length) return "already waiting";
  const w = { org: r.org, country: r.country, date, news: story.url, logoUrl: "", summary: say.reported(r.org, o.name), ai: ai !== "none", group: "", from: o.name, headline: story.title, outlet: o.id, plain: !!r.plain }, id = "n-" + await hash(story.url);
  await env.DB.prepare("INSERT OR IGNORE INTO suggestions (id, body, at) VALUES (?, ?, ?)").bind(id, JSON.stringify(w), iso(now)).run();
  waiting.push({ id, ...w });
  return "waiting for you";
}

/** Headlines kept for the reviewer. They leave when an entry covers them, or after three weeks. */
async function tidy(env, now) {
  const { results } = await env.DB.prepare("SELECT id, body, at FROM suggestions WHERE id LIKE 'n-%'").all(), waiting = [];
  for (const r of results) {
    const w = { id: r.id, ...JSON.parse(r.body) };
    const covered = !w.no && [...await sameAttack(env, w.org, w.country, w.date), ...await nearlySame(env, w.org, w.country, w.date)].length;
    if (covered || Date.parse(r.at) < now - KEEP) await env.DB.prepare("DELETE FROM suggestions WHERE id = ?").bind(r.id).run();
    else waiting.push(w);
  }
  return waiting;
}

/** One run over every outlet that is switched on. One that is down doesn't stop the others. */
export async function readNews(env, { fetcher = fetch, now = Date.now() } = {}) {
  await firstOutlets(env);
  const { results: outlets } = await env.DB.prepare("SELECT * FROM outlets WHERE active = 1 ORDER BY name").all();
  const waiting = await tidy(env, now), room = { left: MOST }, tally = {};
  const settle = (o, error, set = {}) => env.DB.prepare(`UPDATE outlets SET error = ?${error ? "" : ", ok_at = ?"}${Object.keys(set).map((k) => `, ${k} = ?`).join("")} WHERE id = ?`).bind(text(error, 200), ...(error ? [] : [iso(now)]), ...Object.values(set), o.id).run();
  /** One write for many outlets: a run may ask the database only so many questions. D1 takes 100 values at most in each. */
  const together = async (list, set, ...values) => { for (let n = 0; n < list.length; n += 90) { const ids = list.slice(n, n + 90).map((o) => o.id); await env.DB.prepare(`UPDATE outlets SET ${set} WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...values, ...ids).run(); } };
  const work = async (o, stories, since, set) => {
    for (const s of stories.filter((s) => s.at > since && s.at > now - FRESH && s.at < now + 864e5 && from(s.url, o)).sort((a, b) => a.at - b.at)) { const k = await take(env, s, o, waiting, room, now); tally[k] = (tally[k] || 0) + 1; }
    const last = Math.max(0, ...stories.map((s) => s.at).filter((t) => t <= now + 36e5));
    await settle(o, "", { ...set, ...(last ? { seen: iso(last) } : {}) }); // the place moves on only after every story is dealt with
  };
  for (const o of outlets.filter((x) => x.feed)) {
    try {
      const got = await get(fetcher, o.feed, env, { accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9", ...(o.etag ? { "if-none-match": o.etag } : {}) });
      if (!got) { await settle(o, ""); continue; }
      const stories = readFeedXml(got.body()), newest = Math.max(0, ...stories.map((s) => s.at).filter((t) => t <= now));
      if (!stories.length) throw new Error("Its feed is empty.");
      if (newest < now - 60 * 864e5) throw new Error("Its feed has stopped: nothing new for two months.");
      await work(o, stories, Date.parse(o.cursor) || 0, { cursor: iso(Math.max(newest, Date.parse(o.cursor) || 0)), etag: got.etag.slice(0, 200) });
    } catch (e) { await settle(o, e.message); }
  }
  const rest = outlets.filter((x) => !x.feed);
  if (rest.length) {
    try {
      const { found, cursor } = await readGdelt(env, rest, fetcher, now);
      for (const o of rest.filter((o) => found.get(o.id).length)) { const seen = new Set(); try { await work(o, found.get(o.id).filter((s) => !seen.has(s.url) && seen.add(s.url)), 0, { cursor }); } catch (e) { await settle(o, e.message); } }
      await together(rest.filter((o) => !found.get(o.id).length), "error = '', ok_at = ?, cursor = ?", iso(now), cursor);
    } catch (e) { await together(rest, "error = ?", text(e.message, 200)); }
  }
  return { tally };
}
