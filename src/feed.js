// Reads Incident Details (incidentdetails.com, CC BY 4.0) and keeps the calendar in step with it, with nobody involved.
import { checkIncident, normalOrg, publicUrl, text, day, latestDay, COUNTRIES } from "../public/validate.js";
import { usedAI } from "./ai.js";
import { add, markDirty, nearlySame, sameAttack } from "./entries.js";

const NAME = "incident-details", PAGE = 200, IDS = 90; // D1 takes at most 100 values in one query
const CC_BY = /^CC[- ]BY[- ]4\.0\b/i;
const ID = /^INC-\d{4}-\d{1,7}$/;
const GOOD = { confirmed: "confirmed", reported: "reported", disputed: "denied" }; // "claimed" means only the attacker says so: never published by itself

// Leak sites and trackers of leak sites are never linked. Google News links are redirects, so they can't be checked.
export const NEVER = /(^|\.)(ransomlook\.io|ransomware\.live|ransomfeed\.it|ransom-db\.com|breachforums\.\w+|darkforums\.\w+|t\.me|telegram\.\w+|pastebin\.com|news\.google\.com)$/;
const LAST = /(^|\.)(frenchbreaches\.com|bonjourlafuite\.eu\.org|fuitesinfos\.fr|haveibeenpwned\.com|breachnews\.com|x\.com|twitter\.com|reddit\.com|facebook\.com|linkedin\.com)$/;
const NOBODY = /^(un(named|disclosed|identified|known)|multiple|several|various|many|some|dozens|hundreds|thousands|customers|users|clients|an? )\b/i;
const GROUP = /\b(customers|users|clients|subsidiaries|companies|organi[sz]ations|think tanks|repositories|packages|victims)$/i;
const ACCIDENT = /\b(human error|by mistake|mistakenly|inadvertent(ly)?|accidental(ly)?|clerical|sent to the wrong|wrong (attachment|recipient|address)|administrative error|lost (laptop|usb|device|documents?)|faulty (\S+ )?(mailing|email) (script|list|system))\b/i;
const STRONG = /\b(attack(ed|ers?)?|cyber-?attacks?|hack(ed|ers?|ing)|intru(der|ders|sion|sions)|exploited|ransomware|malware|phishing)\b/i;
const HOSTILE = /\b(attack(s|ed|ers?)?|cyber-?attacks?|hack(s|ed|ers?|ing)?|intru(der|ders|sion|sions)|unauthori[sz]ed|ransomware|malware|malicious|phishing|stole|stolen|breached|compromised|exploit(s|ed)?|hijack(ed)?|extort\w*|third party (had )?(accessed|gained)|outside party|cybersecurity incident|cyber incident|breach|leak site|forum|third party|taken|copied|espionage|suspicious)\b/i;

// Records made from a register of breach notices alone. Many notices are about a lost letter or a wrong address, so one
// counts only when the register itself gives an attack as the cause.
const REGISTER = /built from the regulators?'? registers? alone/i, CAUSE = /registers? gives? the cause as (.+?)\.(?:\s|$)/i, ATTACK = /hack|ransom|malware|phish|cyber-?\s?attack|intrusion|skimm/i;
// Records that rest on a gang's own listing, even when they are marked as confirmed, unless somebody else speaks too.
const LISTED = /\b(?:named|listed|posted|appeared) (?:on|by) .{0,80}(?:leak|extortion|ransomware|site|blog)|RansomLook/i, SPOKE = /\b(?:confirmed|said|told|notified|disclosed|acknowledged|announced|reported (?:the|a|that)|according to|statement)\b/i;

/** Cuts at the end of a sentence, or of a clause when the first sentence is too long. */
export function shorten(s, max = 420) {
  s = text(s, 4000);
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1);
  const stop = [...cut.matchAll(/[.!?](?=\s+[A-Z“"'(])/g)].map((m) => m.index + 1).filter((n) => n >= 100 && !/\b(?:[A-Z]|Mr|Mrs|Ms|Dr|St|No|Inc|Ltd|Co|Corp|vs|e\.g|i\.e|U\.S|Dec|Nov|Oct|Sept?|Aug|Jan|Feb)\.$/.test(cut.slice(0, n))).pop();
  if (stop) return cut.slice(0, stop);
  const clause = [...cut.matchAll(/[;,:](?=\s)/g)].map((m) => m.index).filter((n) => n >= 140 && n < max).pop() ?? cut.slice(0, max - 1).lastIndexOf(" ");
  return cut.slice(0, clause) + " …";
}

/** Turns one feed record into an entry, or says why it can't be one. */
export function toEntry(r, now = Date.now()) {
  const skip = (why) => ({ skip: why });
  if (!r || typeof r !== "object" || !ID.test(r.id || "")) return skip("shape");
  if (r.state !== "published") return skip("withdrawn");
  const status = GOOD[r.classification?.confidence];
  if (!status) return skip("claim only");
  const org = text(r.victim?.name, 100);
  if (org.length < 2 || NOBODY.test(org) || GROUP.test(org)) return skip("no single named organisation");
  const places = Array.isArray(r.victim?.countries) ? r.victim.countries.filter((c) => COUNTRIES.includes(c)) : [];
  const date = day(r.dates?.disclosed, latestDay(now));
  if (!date) return skip("no usable date");
  const title = text(r.title, 300), summary = text(r.summary, 4000), words = `${title}. ${summary}`;
  const causes = (r.classification.causes || []).join(" ");
  const loose = r.classification.vector === "misconfiguration" || r.classification.impact === "exposure"; // data left open, unless someone went in
  if (/ICE-[56]\d\d/.test(causes) || r.classification.actorType === "insider" || r.classification.vector === "insider" || (ACCIDENT.test(words) && !STRONG.test(words)) || (loose && !HOSTILE.test(words))) return skip("not an attack");
  if (REGISTER.test(summary) && !ATTACK.test(CAUSE.exec(summary)?.[1] || "")) return skip("a notice that names no attack");
  if (LISTED.test(summary) && !SPOKE.test(summary)) return skip("only on a leak site");
  const links = [...new Set((Array.isArray(r.references) ? r.references : []).map(publicUrl).filter(Boolean))].filter((u) => !NEVER.test(new URL(u).hostname));
  links.sort((a, b) => LAST.test(new URL(a).hostname) - LAST.test(new URL(b).hostname));
  if (!links.length) return skip("no news link");
  const hosts = new Set(), seen = (u) => { const h = new URL(u).hostname.replace(/^www\./, ""); return hosts.has(h) || !hosts.add(h); };
  const best = links.filter((u) => !seen(u)); // one link per news site
  const actors = (Array.isArray(r.actors) ? r.actors : []).filter((a) => a?.name).slice(0, 3);
  const named = actors.length && actors.every((a) => /^(vendor-report|government-attribution|law-enforcement|court|victim-statement)$/.test(a.attribution?.basis || ""));
  const started = day(r.dates?.occurred, date) || "";
  const { value, errors } = checkIncident({
    org, country: places.length && places.length <= 5 ? places[0] : "ZZ", date, started, startedKind: started ? "attack" : "", status,
    ai: usedAI(title, summary) ? "claimed" : "none",
    group: actors.map((a) => text(a.name, 40).replaceAll(",", " ")).join(", ").slice(0, 60), groupStatus: actors.length ? (named ? "confirmed" : "claimed") : "none",
    summary: shorten(summary || title), sources: best.slice(0, 3).map((url) => ({ url })),
  }, now);
  return errors ? skip("failed our checks: " + Object.keys(errors).join(", ")) : { entry: value };
}

async function getJson(fetcher, url, env) {
  const res = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { accept: "application/json", "user-agent": env.AGENT } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The feed answered ${res.status}.`);
  const body = await res.text();
  if (body.length > 3_000_000) throw new Error("The feed sent far more than usual.");
  return JSON.parse(body);
}

/** Links in the first list, then those of the second that fit: five at most, none twice. */
export const mergeSources = (first, more) => { const all = [...first]; for (const s of more) if (all.length < 5 && !all.some((x) => x.url === s.url)) all.push(s); return all; };
const isHibp = (s) => s.url.startsWith("https://haveibeenpwned.com/Breach/"); // this link is how that reader knows the attack is listed
const FIELDS = ["org", "country", "date", "started", "started_kind", "status", "ai", "grp", "grp_status", "summary", "sources"];
async function save(env, record, v, now) {
  const mine = await env.DB.prepare("SELECT * FROM incidents WHERE record = ?").bind(record).first();
  if (!mine) {
    // An entry made from a headline or from Have I Been Pwned: the feed's record knows more, so it takes that entry over
    // and keeps its links and the earlier day.
    const thin = [...await sameAttack(env, v.org, v.country, v.date), ...await nearlySame(env, v.org, v.country, v.date, "AND origin IN ('news', 'hibp')")].find((r) => r.origin === "hibp" || (r.origin === "news" && !r.record));
    if (thin) {
      const links = JSON.parse(thin.sources), sources = mergeSources(mergeSources(v.sources, links.filter(isHibp)), links);
      const date = thin.date < v.date ? thin.date : v.date, started = [v.started, thin.started].find((d) => d && d <= date) || "";
      const row = [v.org, v.country === "ZZ" ? thin.country : v.country, date, started, started ? v.startedKind || thin.started_kind : "", v.status, v.ai === "none" ? thin.ai : v.ai, v.group, v.groupStatus, v.summary, JSON.stringify(sources)];
      await env.DB.batch([env.DB.prepare(`UPDATE incidents SET ${FIELDS.map((f) => f + " = ?").join(", ")}, org_key = ?, origin = 'feed', record = ?, gone = CASE gone WHEN 'person' THEN gone ELSE '' END, rev = rev + 1, changed = ? WHERE id = ?`).bind(...row, normalOrg(v.org), record, new Date(now).toISOString(), thin.id), ...markDirty(env, thin.date, date)]);
      return "took over a thinner entry";
    }
    // Someone may have added the same attack by hand: keep their words, add the feed's links, don't list it twice.
    const twin = (await sameAttack(env, v.org, v.country, v.date)).find((r) => r.origin === "person" && !r.record);
    if (!twin) { await env.DB.batch(add(env, record.toLowerCase(), v, { origin: "feed", record, now })); return "added"; }
    const sources = mergeSources(JSON.parse(twin.sources), v.sources);
    const first = v.date < twin.date && v.date >= twin.started ? v.date : twin.date; // the earlier report wins
    await env.DB.batch([env.DB.prepare("UPDATE incidents SET record = ?, sources = ?, date = ?, rev = rev + 1, changed = ? WHERE id = ?").bind(record, JSON.stringify(sources), first, new Date(now).toISOString(), twin.id), ...markDirty(env, twin.date, first)]);
    return "joined";
  }
  if (mine.origin === "person" || mine.gone === "person") return "kept"; // a person's words and take-downs win
  const next = [v.org, v.country, v.date, v.started, v.startedKind, v.status, v.ai, v.group, v.groupStatus, v.summary, JSON.stringify(mergeSources(v.sources, JSON.parse(mine.sources).filter(isHibp)))];
  if (!mine.gone && FIELDS.every((f, n) => mine[f] === next[n])) return "same";
  await env.DB.batch([
    env.DB.prepare(`UPDATE incidents SET ${FIELDS.map((f) => f + " = ?").join(", ")}, org_key = ?, gone = '', rev = rev + 1, changed = ? WHERE id = ?`).bind(...next, normalOrg(v.org), new Date(now).toISOString(), mine.id),
    ...markDirty(env, mine.date, v.date)]);
  return "updated";
}

async function remove(env, record, now) {
  const mine = await env.DB.prepare("SELECT id, date, origin, gone FROM incidents WHERE record = ?").bind(record).first();
  if (!mine || mine.gone || mine.origin === "person") return false;
  await env.DB.batch([env.DB.prepare("UPDATE incidents SET gone = 'feed', rev = rev + 1, changed = ? WHERE id = ?").bind(new Date(now).toISOString(), mine.id), ...markDirty(env, mine.date)]);
  return true;
}

/**
 * One run. Reads the feed's list of changes from where the last run stopped, a page at a time, and moves on only after
 * a whole page is dealt with. The list alone settles most records; a page with more to look up than this run has
 * requests left is asked for again, shorter. Anything unexpected stops the run and leaves the calendar as it was.
 */
export async function readFeed(env, { fetcher = fetch, now = Date.now(), budget = +env.FEED_REQUESTS || 45 } = {}) {
  const base = env.FEED_URL, from = env.FEED_FROM;
  await env.DB.prepare("INSERT OR IGNORE INTO feeds (name, cursor) VALUES (?, ?)").bind(NAME, from + "T00:00:00Z").run();
  const state = await env.DB.prepare("SELECT * FROM feeds WHERE name = ?").bind(NAME).first();
  const tally = {}, count = (k) => { tally[k] = (tally[k] || 0) + 1; };
  let cursor = state.cursor, used = 0, more = true;
  const leaves = (i) => i.state === "withdrawn" || !GOOD[i.confidence], old = (i) => i.disclosed && i.disclosed < from;
  const list = async (limit) => {
    const page = await getJson(fetcher, `${base}/changes?since=${encodeURIComponent(cursor)}&limit=${limit}`, env); used++;
    if (!page || !Array.isArray(page.items) || page.items.some((i) => !ID.test(i?.id || ""))) throw new Error("The feed changed its shape.");
    if (!CC_BY.test(page.license)) throw new Error("The feed changed its licence.");
    if (page.items.length > limit) throw new Error("The feed sent more than was asked for.");
    return page;
  };
  try {
    while (more && used + 2 <= budget) {
      let page = await list(PAGE);
      const ask = page.items.flatMap((i, n) => leaves(i) || old(i) ? [] : [n]); // places of the records to look up
      if (ask.length > budget - used) {
        const room = budget - used - 1; if (room < 1) break;
        page = await list(ask[room]); // everything before the first record that doesn't fit
        if (page.items.filter((i) => !leaves(i) && !old(i)).length > room) break; // the list changed meanwhile
      }
      const leaving = page.items.filter(leaves).map((i) => i.id), ours = new Set();
      for (let n = 0; n < leaving.length; n += IDS) {
        const some = leaving.slice(n, n + IDS);
        const { results } = await env.DB.prepare(`SELECT record FROM incidents WHERE origin = 'feed' AND gone = '' AND record IN (${some.map(() => "?").join(",")})`).bind(...some).all();
        for (const r of results) ours.add(r.record);
      }
      // A page that takes down most of what it touches looks like a fault there, not like corrections.
      if (ours.size > 10) throw new Error(`The feed withdrew ${ours.size} entries at once.`);
      for (const item of page.items) {
        if (leaves(item)) { count(ours.has(item.id) && await remove(env, item.id, now) ? "removed" : "not published"); continue; }
        if (old(item)) { count("older than the calendar"); continue; }
        const record = await getJson(fetcher, `${base}/incidents/${item.id}`, env); used++;
        if (record && !CC_BY.test(record.license)) throw new Error("The feed changed its licence.");
        const { entry, skip } = record ? toEntry(record, now) : { skip: "missing" };
        if (entry && entry.date >= from) count(await save(env, item.id, entry, now));
        else { count(skip || "older than the calendar"); await remove(env, item.id, now); }
      }
      more = page.more === true;
      if (typeof page.next === "string" && page.next.length < 200) { if (more && page.next === cursor) throw new Error("The feed stopped moving on."); cursor = page.next; } else more = false;
      await env.DB.prepare("UPDATE feeds SET cursor = ? WHERE name = ?").bind(cursor, NAME).run();
    }
    await env.DB.prepare("UPDATE feeds SET ok_at = ?, error = '', fails = 0 WHERE name = ?").bind(new Date(now).toISOString(), NAME).run();
    return { tally, more };
  } catch (e) {
    await env.DB.prepare("UPDATE feeds SET error = ?, fails = fails + 1 WHERE name = ?").bind(text(e.message, 200), NAME).run();
    return { tally, more, error: e.message };
  }
}
