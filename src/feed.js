// Reads Incident Details (incidentdetails.com, CC BY 4.0) and keeps the calendar in step with it, with nobody involved.
import { checkIncident, normalOrg, publicUrl, text, day, latestDay, COUNTRIES } from "../public/validate.js";
import { SECTORS } from "../public/icons.js";
import { usedAI } from "./ai.js";
import { add, closest, isRegister, markDirty, nearlySame, sameAttack } from "./entries.js";

// Raise RULES when a change to this file should also reach entries that are already here: every one of them is then
// looked up once more, with the requests that a run has to spare.
const RULES = 4, AGAIN = "incident-details-again";
const NAME = "incident-details", PAGE = 200, IDS = 90; // D1 takes at most 100 values in one query
const CC_BY = /^CC[- ]BY[- ]4\.0\b/i;
const ID = /^INC-\d{4}-\d{1,7}$/;
const GOOD = { confirmed: "confirmed", reported: "reported", disputed: "denied" }; // "claimed" means only the attacker says so: never published by itself

// Leak sites and trackers of leak sites are never linked. Google News links are redirects, so they can't be checked.
export const NEVER = /(^|\.)(ransomlook\.io|ransomware\.live|ransomfeed\.it|ransom-db\.com|breachforums\.\w+|darkforums\.\w+|t\.me|telegram\.\w+|pastebin\.com|news\.google\.com)$/;
const LAST = /(^|\.)(frenchbreaches\.com|bonjourlafuite\.eu\.org|fuitesinfos\.fr|haveibeenpwned\.com|breachnews\.com|x\.com|twitter\.com|reddit\.com|facebook\.com|linkedin\.com)$/;
// Places where stolen data is searched, traded or passed around, and addresses that show nothing about the attack.
const NO_NEWS = /(^|\.)(dehashed\.com|vigilante\.pw|leaked\.cx|leakforums\.\w+|sinister\.ly|memoryhackers\.org|wikileaks\.org|discord\.(com|gg)|prnt\.sc|sprunge\.us|webcache\.googleusercontent\.com|kiwifarms\.\w+)$|^(www\.)?google\.com$/;
/** Whether an address says something about the attack: not a site's front page, nor a general list, nor one of those places. */
export const tells = (url) => { const u = new URL(url); return !(u.pathname === "/" && !u.search) && !(u.hostname === "haveibeenpwned.com" && !u.pathname.startsWith("/Breach/")) && !NEVER.test(u.hostname) && !NO_NEWS.test(u.hostname); };
/** The links that say something about the attack, or all of them when none does. */
const telling = (links, url = (x) => x) => { const good = links.filter((x) => tells(url(x))); return good.length ? good : links; };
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
  const stop = [...cut.matchAll(/[.!?](?=\s+[A-Z“"'(])/g)].map((m) => m.index + 1).filter((n) => n >= 100 && !/\b(?:[A-Z]|Mr|Mrs|Ms|Dr|St|No|Inc|Ltd|Co|Corp|vs|e\.g|i\.e|U\.S|[ap]\.m|Dec|Nov|Oct|Sept?|Aug|Jan|Feb)\.$/.test(cut.slice(0, n))).pop();
  if (stop) return cut.slice(0, stop);
  const clause = [...cut.matchAll(/[;,:](?=\s)/g)].map((m) => m.index).filter((n) => n >= 140 && n < max).pop() ?? cut.slice(0, max - 1).lastIndexOf(" ");
  return cut.slice(0, clause) + " …";
}

const sentences = (s) => s.split(/(?<=[.!?][”"’)]?)(?<!\b(?:[A-Z]|Mr|Mrs|Ms|Dr|St|No|Inc|Ltd|Co|Corp|vs|e\.g|i\.e|U\.S|[ap]\.m|Dec|Nov|Oct|Sept?|Aug|Jan|Feb)\.)\s+(?=[\p{Lu}\d“"'(])/u);
const SAYS = /\b(confirm(s|ed|ing)|acknowledg(es|ed|ing)|admit(s|ted)|disclos(es|ed)|announc(es|ed)|notif(ies|ied)|inform(s|ed)|warn(s|ed)|apologi[sz]ed|said|says|told|wrote|emailed|answered|replied|posted a|denie[sd]|denying|rejects|rejected)\b/i;
const NOT_SAID = /\b(has|have|had|did|does|do) not (\w+ ){0,4}?(confirm|comment|sa(y|id)|mention|respond|disclos|name|give)\w*|\bsaid (it|they) (had |has |have )?found no (intrusion|breach|attack)|\b(he|she|they|who) (said|says|told)\b|\bit sa(ys|id) it (stole|took|holds|has)\b/gi;
const BY_OTHERS = /\b(group|gang|crew|hackers?|actors?|attackers?|intruders?|seller|poster|user|account)\b[^.;:]{0,60}?\b(said|says|told|confirmed|announced|warned|posted a)\b/gi;
const DENIED = /\b(den(y|ies|ied|ying)|false|no (evidence|sign|trace|impact)|reject(s|ed)|disput(es|ed)|refut(es|ed))\b/i;
const CLAIM = /\b(claim(s|ed|ing)?|(listed|named) [^.]{0,120}\bsite|leak site|extortion site|crim\w+ forum|calling (him|her|them)sel(f|ves)|threat actor)\b/i;
/** Whether the organisation or an authority speaks in this text, and not only the attacker. */
function speaks(s, org, actors = []) {
  const name = org.split(/[\s,]+/).find((w) => w.length > 2 && !/^(the|group|city|bank|university)$/i.test(w)) || org;
  for (const a of actors) s = s.replaceAll(a, "The group"); // "Everest said" is the group speaking
  return SAYS.test(s.replace(NOT_SAID, " ").replace(BY_OTHERS, (all) => all.includes(name) ? all : " "));
}
/**
 * The feed often tells the story in order: first the group's claim, sentences later what the organisation said. Cut
 * short, an attack marked "confirmed" or "disputed" would then show nothing but the claim. In that case the feed's own
 * headline and the sentence in which the organisation or an authority speaks take the place of the opening.
 */
export function tell(org, title, summary, status, actors = []) {
  const cut = shorten(summary || title);
  if (!["confirmed", "denied"].includes(status) || !summary || cut === text(summary, 4000)) return cut;
  if (status === "denied" ? DENIED.test(cut) : !CLAIM.test(cut) || speaks(cut, org, actors)) return cut;
  const answer = sentences(text(summary, 4000)).find((x) => !cut.includes(x) && speaks(x, org, actors) && (status !== "denied" || DENIED.test(x))); if (!answer) return cut;
  const head = title.replace(/[.\s]*$/, "."); return head.length > 200 ? shorten(answer) : `${head} ${shorten(answer, 460 - head.length)}`;
}

/** The feed names the countries that an attack touched, not where the organisation is at home. */
const placesOf = (r) => Array.isArray(r.victim?.countries) ? r.victim.countries.filter((c) => COUNTRIES.includes(c)) : [];

const countryIn = new Intl.DisplayNames(["en"], { type: "region" });
const BRANCH = "campus|branch|subsidiary|unit|arm|division|office|hospital|store|shop|website";
/**
 * The one country whose branch was hit, when the feed says so: James Cook University is at home in Australia, but the
 * data was that of students at its Singapore campus. The title has to name it, or the text has to say "its ... campus".
 */
export function branchOf(r) {
  const title = text(r.title, 300), summary = text(r.summary, 4000);
  const named = placesOf(r).filter((c) => { const n = countryIn.of(c); return new RegExp(`\\b${n}\\b`).test(title) || new RegExp(`\\bits ${n} (?:${BRANCH})\\b`).test(summary); });
  return named.length === 1 ? named[0] : "";
}

/** Turns one feed record into an entry, or says why it can't be one. `home` is the organisation's own country, when it was looked up. */
export function toEntry(r, now = Date.now(), home = "") {
  const skip = (why) => ({ skip: why });
  if (!r || typeof r !== "object" || !ID.test(r.id || "")) return skip("shape");
  if (r.state !== "published") return skip("withdrawn");
  const status = GOOD[r.classification?.confidence];
  if (!status) return skip("claim only");
  const org = text(r.victim?.name, 100);
  if (org.length < 2 || NOBODY.test(org) || GROUP.test(org)) return skip("no single named organisation");
  const places = placesOf(r);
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
  const best = telling(links).filter((u) => !seen(u)); // one link per news site
  const actors = (Array.isArray(r.actors) ? r.actors : []).filter((a) => a?.name).slice(0, 3);
  const named = actors.length && actors.every((a) => /^(vendor-report|government-attribution|law-enforcement|court|victim-statement)$/.test(a.attribution?.basis || ""));
  const started = day(r.dates?.occurred, date) || "";
  const { value, errors } = checkIncident({
    org, country: home || (places.length && places.length <= 5 ? places[0] : "ZZ"), date, started, startedKind: started ? "attack" : "", status,
    ai: usedAI(title, summary) ? "claimed" : "none",
    group: actors.map((a) => text(a.name, 40).replaceAll(",", " ")).join(", ").slice(0, 60), groupStatus: actors.length ? (named ? "confirmed" : "claimed") : "none",
    summary: tell(org, title, summary, status, actors.map((a) => text(a.name, 100)).filter((a) => a.length > 2 && !org.includes(a))), sources: best.slice(0, 3).map((url) => ({ url })),
  }, now);
  return errors ? skip("failed our checks: " + Object.keys(errors).join(", ")) : { entry: value };
}

const sectorOf = (r) => (Array.isArray(r?.victim?.sectors) ? r.victim.sectors : []).find((s) => typeof s === "string" && Object.hasOwn(SECTORS, s)) || "";
/** Keeps the sector beside the entry. It only picks an icon, so it doesn't count as a change to the entry. */
const keepSector = (env, record, sector) => sector ? env.DB.batch([
  env.DB.prepare("INSERT OR IGNORE INTO dirty (month) SELECT substr(date, 1, 7) FROM incidents WHERE record = ?1 AND NOT EXISTS (SELECT 1 FROM sectors WHERE record = ?1 AND sector = ?2)").bind(record, sector),
  env.DB.prepare("INSERT INTO sectors (record, sector) VALUES (?1, ?2) ON CONFLICT (record) DO UPDATE SET sector = ?2").bind(record, sector),
]) : null;

async function getJson(fetcher, url, env) {
  const res = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(20_000), headers: { accept: "application/json", "user-agent": env.AGENT } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The feed answered ${res.status}.`);
  const body = await res.text();
  if (body.length > 3_000_000) throw new Error("The feed sent far more than usual.");
  return JSON.parse(body);
}

/**
 * Where the organisation is at home. Only asked when an attack touched several countries: the feed's first one is usually
 * right, but HelloFresh of Berlin stood under Canada. Its public files on GitHub hold one page an organisation. A
 * register's country only fills a gap there: it is often a branch, such as Foxconn's in the United States. null: it
 * couldn't be asked.
 */
async function homeOf(fetcher, r, env) {
  const [id, nn] = /^ORG-(\d\d)\d{1,8}$/.exec(r.victim?.id || "") || []; if (!id || !env.FEED_FILES) return "";
  try {
    const o = await getJson(fetcher, `${env.FEED_FILES}/organizations/${nn}/${id}.json`, env); if (!o || o.id !== id) return "";
    const known = (c) => COUNTRIES.includes(c) ? c : "", listed = (Array.isArray(o.registry) ? o.registry : []).find((x) => x?.status === "accepted" && known(x.country));
    return (placesOf(r).length <= 5 && known(o.country)) || known(listed?.country); // of an attack on many countries, the page's own is a guess too
  } catch { return null; }
}

/** Links in the first list, then those of the second that fit: five at most, none twice. One that is in both gets the register's name, if it has one: by that it is kept later. */
export const mergeSources = (first, more) => {
  const all = [...first];
  for (const s of more) { const n = all.findIndex((x) => x.url === s.url); if (n < 0) { if (all.length < 5) all.push(s); } else if (isRegister(s)) all[n] = { ...all[n], name: s.name }; }
  return all;
};
const mergeLinks = (first, more) => mergeSources([], telling([...first, ...more], (s) => s.url)); // the same, without front pages when there is something better
const isHibp = (s) => s.url.startsWith("https://haveibeenpwned.com/Breach/"); // this link is how that reader knows the attack is listed
const FIELDS = ["org", "country", "date", "started", "started_kind", "status", "ai", "grp", "grp_status", "summary", "sources"];
const found = (s) => isHibp(s) || isRegister(s) || !!s.date; // links that other readers added: Have I Been Pwned's page, US registers, and headlines, which carry a day
async function save(env, record, v, now, sure = true) {
  const mine = await env.DB.prepare("SELECT * FROM incidents WHERE record = ?").bind(record).first();
  if (!sure && mine && !mine.gone && mine.country !== "ZZ") v = { ...v, country: mine.country }; // the home country couldn't be asked this time
  if (!mine) {
    // An entry made from a headline, a US register or Have I Been Pwned: the feed's record knows more, so it takes that entry over
    // and keeps its links and the earlier day.
    const thin = closest([...await sameAttack(env, v.org, v.country, v.date, v.started), ...await nearlySame(env, v.org, v.country, v.date, "AND origin IN ('news', 'hibp', 'notice')", v.started)].filter((r) => ["hibp", "notice"].includes(r.origin) || (r.origin === "news" && !r.record)), v.date, v.started);
    if (thin) {
      const links = JSON.parse(thin.sources), sources = mergeLinks(mergeLinks(v.sources, links.filter(isHibp)), links);
      const date = thin.date < v.date ? thin.date : v.date, started = [v.started, thin.started].find((d) => d && d <= date) || "";
      const row = [v.org, v.country === "ZZ" ? thin.country : v.country, date, started, started ? v.startedKind || thin.started_kind : "", v.status, v.ai === "none" ? thin.ai : v.ai, v.group, v.groupStatus, v.summary, JSON.stringify(sources)];
      await env.DB.batch([env.DB.prepare(`UPDATE incidents SET ${FIELDS.map((f) => f + " = ?").join(", ")}, org_key = ?, origin = 'feed', record = ?, gone = CASE gone WHEN 'person' THEN gone ELSE '' END, rev = rev + 1, changed = ? WHERE id = ? AND origin != 'person'`).bind(...row, normalOrg(v.org), record, new Date(now).toISOString(), thin.id), ...markDirty(env, thin.date, date)]);
      return "took over a thinner entry";
    }
    // Someone may have added the same attack by hand: keep their words, add the feed's links, don't list it twice.
    const twin = closest((await sameAttack(env, v.org, v.country, v.date)).filter((r) => r.origin === "person" && !r.record), v.date);
    if (!twin) { await env.DB.batch(add(env, record.toLowerCase(), v, { origin: "feed", record, now })); await rehome(env, v, now); return "added"; }
    const sources = mergeSources(JSON.parse(twin.sources), v.sources);
    const first = v.date < twin.date && v.date >= twin.started ? v.date : twin.date; // the earlier report wins
    await env.DB.batch([env.DB.prepare("UPDATE incidents SET record = ?, sources = ?, date = ?, rev = rev + 1, changed = ? WHERE id = ?").bind(record, JSON.stringify(sources), first, new Date(now).toISOString(), twin.id), ...markDirty(env, twin.date, first)]);
    return "joined";
  }
  if (mine.origin === "person" || mine.gone === "person") return "kept"; // a person's words and take-downs win
  if (mine.id !== record.toLowerCase()) { // it took over a thinner entry: what only that one knew stays
    v = { ...v, country: v.country === "ZZ" ? mine.country : v.country, date: mine.date < v.date ? mine.date : v.date, ai: v.ai === "none" ? mine.ai : v.ai };
    v.started = [v.started, mine.started].find((d) => d && d <= v.date) || ""; v.startedKind = v.started ? v.startedKind || mine.started_kind : "";
  }
  const others = JSON.parse(mine.sources), kept = mine.id === record.toLowerCase() ? others.filter(found) : [...others.filter(found), ...others]; // its news links stay too
  const next = [v.org, v.country, v.date, v.started, v.startedKind, v.status, v.ai, v.group, v.groupStatus, v.summary, JSON.stringify(mergeLinks(v.sources, kept))];
  if (!mine.gone && FIELDS.every((f, n) => mine[f] === next[n])) return "same";
  await env.DB.batch([
    env.DB.prepare(`UPDATE incidents SET ${FIELDS.map((f) => f + " = ?").join(", ")}, org_key = ?, gone = '', rev = rev + 1, changed = ? WHERE id = ? AND origin != 'person' AND gone != 'person'`).bind(...next, normalOrg(v.org), new Date(now).toISOString(), mine.id),
    ...markDirty(env, mine.date, v.date)]);
  return "updated";
}

/** Moves a headline's link to another attack on the same organisation when that one is nearer to the day of the story. */
async function rehome(env, v, now) {
  const rows = (await sameAttack(env, v.org, v.country, v.date)).filter((r) => !r.gone).map((r) => ({ ...r, links: JSON.parse(r.sources) })), changed = new Set();
  if (rows.length < 2) return;
  for (const from of rows.filter((r) => r.origin !== "person")) for (const s of from.links.filter((x) => x.date && !isHibp(x))) {
    const to = closest(rows, s.date);
    if (to === from || from.links.length < 2 || to.links.length >= 5) continue; // an entry never loses its only link
    from.links = from.links.filter((x) => x !== s); if (!to.links.some((x) => x.url === s.url)) to.links.push(s);
    changed.add(from).add(to);
  }
  if (changed.size) await env.DB.batch([...changed].flatMap((r) => [env.DB.prepare("UPDATE incidents SET sources = ?, rev = rev + 1, changed = ? WHERE id = ? AND rev = ?").bind(JSON.stringify(r.links), new Date(now).toISOString(), r.id, r.rev), ...markDirty(env, r.date)]));
}

async function remove(env, record, now) {
  const mine = await env.DB.prepare("SELECT id, date, origin, gone FROM incidents WHERE record = ?").bind(record).first();
  if (!mine || mine.gone || mine.origin === "person") return false;
  await env.DB.batch([env.DB.prepare("UPDATE incidents SET gone = 'feed', rev = rev + 1, changed = ? WHERE id = ? AND origin != 'person' AND gone = ''").bind(new Date(now).toISOString(), mine.id), ...markDirty(env, mine.date)]);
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
  if (!state.ok_at && !state.fails) await env.DB.prepare("INSERT OR IGNORE INTO feeds (name, cursor) VALUES (?, ?)").bind(AGAIN, `${RULES} done`).run(); // a new site reads everything by today's rules anyway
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
  const look = async (id) => {
    const record = await getJson(fetcher, `${base}/incidents/${id}`, env); used++;
    if (record && !CC_BY.test(record.license)) throw new Error("The feed changed its licence.");
    let home = ""; if (record && GOOD[record.classification?.confidence] && placesOf(record).length > 1 && !(home = branchOf(record))) { home = await homeOf(fetcher, record, env); used++; }
    return { ...(record ? toEntry(record, now, home || "") : { skip: "missing" }), sure: home !== null, sector: sectorOf(record) };
  };
  /** Entries read by older rules, once more, the newest first. It only corrects: taking down stays with the list of changes. */
  const again = async () => {
    const at = (await env.DB.prepare("SELECT cursor FROM feeds WHERE name = ?").bind(AGAIN).first())?.cursor || ""; if (at === `${RULES} done`) return;
    let last = at.startsWith(`${RULES} INC-`) ? at.slice(`${RULES} `.length) : "";
    const { results } = await env.DB.prepare("SELECT record FROM incidents WHERE origin = 'feed' AND gone = '' AND record < ? ORDER BY record DESC LIMIT ?").bind(last || "~", budget).all();
    const keep = (cursor) => env.DB.prepare("INSERT INTO feeds (name, cursor) VALUES (?1, ?2) ON CONFLICT (name) DO UPDATE SET cursor = ?2").bind(AGAIN, `${RULES} ${cursor}`).run();
    try {
      for (const { record } of results) {
        if (used + 2 > budget) return;
        const { entry, sure, sector } = await look(record);
        if (entry) { const did = await save(env, record, entry, now, sure); await keepSector(env, record, sector); await rehome(env, entry, now); count(did === "same" ? "looked at again" : "corrected"); }
        if (!sure) return; // the home country couldn't be asked, so the next run starts with this one again
        last = record;
      }
      if (results.length < budget) last = "done";
    } finally { if (last) await keep(last); }
  };
  try {
    while (more && used + 2 <= budget) {
      let page = await list(PAGE);
      const ask = page.items.flatMap((i, n) => leaves(i) || old(i) ? [] : [n]); // places of the records to look up
      if (ask.length * 2 > budget - used) { // each may need a second question, for the home country
        const room = Math.floor((budget - used - 1) / 2); if (room < 1) break;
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
        const { entry, skip, sure, sector } = await look(item.id);
        if (entry && entry.date >= from) { count(await save(env, item.id, entry, now, sure)); await keepSector(env, item.id, sector); }
        else { count(skip || "older than the calendar"); await remove(env, item.id, now); }
      }
      more = page.more === true;
      if (typeof page.next === "string" && page.next.length < 200) { if (more && page.next === cursor) throw new Error("The feed stopped moving on."); cursor = page.next; } else more = false;
      await env.DB.prepare("UPDATE feeds SET cursor = ? WHERE name = ?").bind(cursor, NAME).run();
    }
    await env.DB.prepare("UPDATE feeds SET ok_at = ?, error = '', fails = 0 WHERE name = ?").bind(new Date(now).toISOString(), NAME).run();
    if (!more) try { await again(); } catch (e) { count("second look stopped: " + text(e.message, 80)); } // it goes on in the next run
    return { tally, more };
  } catch (e) {
    await env.DB.prepare("UPDATE feeds SET error = ?, fails = fails + 1 WHERE name = ?").bind(text(e.message, 200), NAME).run();
    return { tally, more, error: e.message };
  }
}
