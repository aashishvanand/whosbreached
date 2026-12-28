// Reads the public list of breaches from Have I Been Pwned (haveibeenpwned.com, CC BY 4.0). The first run brings in its
// whole history, later runs only what changed. Only the company-level list is read: no email address is ever looked up.
import { checkIncident, COUNTRIES, day, hostedLogo, latestDay, normalOrg, publicUrl, text } from "../public/validate.js";
import { usedAI } from "./ai.js";
import { COLUMNS, alike, closest, monthOf, near } from "./entries.js";
import { NEVER, mergeSources, shorten } from "./feed.js";

const NAME = "hibp", LIST = "https://haveibeenpwned.com/api/v3/breaches", EVERY = 6 * 36e5, SMALLEST = 900, MANY = 10;
// Places where stolen data is searched, traded or passed around, and addresses that show nothing about the attack.
const NO_NEWS = /(^|\.)(dehashed\.com|vigilante\.pw|leaked\.cx|leakforums\.\w+|sinister\.ly|memoryhackers\.org|wikileaks\.org|discord\.(com|gg)|prnt\.sc|sprunge\.us|webcache\.googleusercontent\.com|kiwifarms\.\w+)$|^(www\.)?google\.com$/;
/** Whether an address says something about the attack: not a site's front page, nor one of those places. */
export const tells = (url) => { const u = new URL(url); return !(u.pathname === "/" && !u.search) && !NEVER.test(u.hostname) && !NO_NEWS.test(u.hostname); };
export const pageOf = (name) => `https://haveibeenpwned.com/Breach/${name}`;
const NAMED = /^[\w.-]{1,60}$/;

// Places where criminals trade, and services for attacking others, aren't companies that were attacked.
const TRADE = String.raw`(?:hacking|carding|"?carding"?|cracking|cyber-?crime|crimeware|doxx?ing|"doxx?ing"|account hijacking|SIM swapping|booter|DDoS[- ]for[- ]hire)`;
const CRIME = new RegExp(String.raw`\b(?:the|a|an|of|popular|known|malicious|russian|roblox|game) ["“]?${TRADE}["”]?(?: [^.]{0,60}?)? (?:forum|website|site|community|marketplace|service|maker|company)\b`, "i");
const POSTED = new RegExp(String.raw`\b(?:to|on|in|within|among|amongst|across|via|through) (?:(?:a|an|the|another|one|popular|public|well-known|rival|online|prominent) )*["“]?(?:hack|crack|card)\w*["”]? (?:forum|website|site|marketplace|communit(?:y|ies))s?\b`, "gi");
const TRADERS = /^(AbuseWithUs|Altenen|BreachForums\w*|CardingMafia\w*|CrackCommunity|Doxbin\w*|HackForums|LizardSquad|MPGH|QuantumBooter|RaidForums|SocialEngineered|Verified|WeLeakInfo)$/;
// Data left open or gathered from public pages is not an attack, unless the text says that somebody broke in.
const LOOSE = /\b(scrap(ed|ing|e)|unsecured|unprotected|misconfigur\w+|publicly (accessible|facing|exposed|available)|left (\w+ )?(open|exposed|unprotected)|without a password|no password|inadvertent\w*|accidental\w*|mistakenly|by mistake|enumerat\w+|aggregat\w+)\b/i;
const BROKEN = /\b(hacked|hackers?|attack(ed|er|ers|s)?|(suffered|suffering|disclosed|confirmed|discovered|acknowledged|experienced|had|of) (a|an|the|another|multiple|their \w+) (\w+ ){0,2}(breach|intrusion|attack)(es)?|was breached|were breached|breached by|compromised|intrusion|stolen|stole|ransom\w*|extort\w*|exploit(ed|ing)|unauthori[sz]ed|malicious|defaced)\b/i;
const FALSE = /\b(proven (to be )?false|(was|is) (a )?(hoax|fake)|not (the result of )?a (data )?breach of)\b/i;

// The list gives no country. Only an address or a description that names one plainly counts; otherwise none is shown.
const TLD = { uk: "GB", au: "AU", fr: "FR", de: "DE", ca: "CA", ru: "RU", nl: "NL", pl: "PL", dk: "DK", fi: "FI", hu: "HU", cz: "CZ", lt: "LT", es: "ES", pt: "PT", ro: "RO", bg: "BG", be: "BE", jp: "JP", kr: "KR", vn: "VN", ir: "IR", lk: "LK", no: "NO", nz: "NZ" };
const PEOPLE = Object.fromEntries("American US|Australian AU|Austrian AT|Bangladeshi BD|Belgian BE|Brazilian BR|British GB|Bulgarian BG|Canadian CA|Chilean CL|Chinese CN|Colombian CO|Croatian HR|Czech CZ|Danish DK|Dutch NL|Egyptian EG|Estonian EE|Finnish FI|French FR|German DE|Greek GR|Hungarian HU|Icelandic IS|Indian IN|Indonesian ID|Iranian IR|Irish IE|Israeli IL|Italian IT|Japanese JP|Kenyan KE|Latvian LV|Lithuanian LT|Malaysian MY|Mexican MX|Nigerian NG|Norwegian NO|Pakistani PK|Peruvian PE|Polish PL|Portuguese PT|Romanian RO|Russian RU|Senegalese SN|Serbian RS|Singaporean SG|Slovak SK|Slovenian SI|Spanish ES|Swedish SE|Swiss CH|Taiwanese TW|Thai TH|Turkish TR|Ukrainian UA|Vietnamese VN|US US|UK GB|New_Zealand NZ|South_African ZA|South_Korean KR|Hong_Kong HK|Sri_Lankan LK".split("|").map((p) => { const [a, b] = p.split(" "); return [a.replace("_", " "), b]; }));
const FROM = new RegExp(String.raw`\b(?:the|an?) (?:[a-z][\w-]* ){0,2}(${Object.keys(PEOPLE).join("|")}) (?!and\b|hack|cyber-?crim|government|users|citizens|customers|language|speaking|speakers)[\w"“-]+`);
export function countryOf(domain, about, org = "") {
  const parts = domain.toLowerCase().split("."), tld = parts.at(-1), under = parts.length > 2 && /^(com?|gov|org|net|ac|edu|gob|gouv|or)$/.test(parts.at(-2));
  if (TLD[tld]) return TLD[tld];
  if (under && COUNTRIES.includes(tld.toUpperCase())) return tld.toUpperCase();
  const first = about.split(/[.!?]\s/)[0], at = first.indexOf(org); // what comes after the name is about somebody else
  const people = FROM.exec(at > 0 ? first.slice(0, at + org.length) : first)?.[1];
  return people ? PEOPLE[people] : "ZZ";
}

const ENTITY = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", mdash: "—", ndash: "–" };
const plain = (s) => text(String(s || "").replace(/<[^>]{0,2000}>/g, "").replace(/&(\w+|#39);/g, (all, n) => ENTITY[n] ?? all), 4000);
const titled = (s) => text(s, 120).replace(/\s*\((?:[^()]*\b20\d\d\b[^()]*|\d+M)\)$/, "").replace(/ Data Breach$/i, "");

/** Turns one breach into an entry, or says why it can't be one. */
export function toEntry(b, now = Date.now()) {
  const skip = (why) => ({ skip: why });
  if (b.IsVerified !== true || b.IsFabricated) return skip("not verified");
  if (b.IsSpamList || b.IsMalware || b.IsStealerLog) return skip("a collection, not one organisation");
  if (b.IsRetired) return skip("retired");
  if (!b.Domain) return skip("no organisation's address");
  const about = plain(b.Description), org = titled(b.Title), first = about.split(/(?<=[.!?])\s+(?=[A-Z"“])/)[0];
  if (FALSE.test(about)) return skip("said to be false");
  if (TRADERS.test(b.Name) || CRIME.test(first.replace(POSTED, ""))) return skip("a place for criminals");
  if (/\b(dump|scrap(e|ed|ing))\b/i.test(b.Title) || /\bscraped (via|from)\b/i.test(first) || (LOOSE.test(about) && !BROKEN.test(about.replace(POSTED, "")))) return skip("not an attack");
  const date = day(String(b.AddedDate).slice(0, 10), latestDay(now)); if (!date) return skip("no usable date");
  const started = day(b.BreachDate, date) || "";
  // The organisation's own notice first, then news that the description links to, then the page the facts come from.
  const own = publicUrl(b.DisclosureUrl), links = [own, ...[...String(b.Description).matchAll(/href="([^"]{1,600})"/g)].map((m) => publicUrl(m[1].replaceAll("&amp;", "&")))]
    .filter((u) => u && tells(u) && !/(^|\.)(haveibeenpwned|troyhunt|wikipedia|twitter|x)\.(com|org)$/.test(new URL(u).hostname));
  if (own && !links.includes(own)) links.unshift(own); // its own notice counts wherever it stands
  const seen = new Set(), best = links.filter((u) => { const k = u.replace("//www.", "//"); return !seen.has(k) && seen.add(k); });
  const { value, errors } = checkIncident({
    org, country: countryOf(b.Domain, about, org), date, started, startedKind: started ? "attack" : "", status: own ? "confirmed" : "verified",
    ai: usedAI(about) ? "claimed" : "none", group: "", groupStatus: "none", summary: shorten(about),
    sources: [...best.slice(0, 2).map((url) => ({ url })), { url: pageOf(b.Name), name: "Have I Been Pwned" }],
  }, now);
  return errors ? skip("failed our checks: " + Object.keys(errors).join(", ")) : { entry: { ...value, logo: b.IsSensitive || /\/(List|Email)\.png$/i.test(b.LogoPath) ? "" : hostedLogo(b.LogoPath) } };
}

const DATA = ["org", "country", "date", "started", "started_kind", "status", "ai", "grp", "grp_status", "summary", "sources", "logo"];
const rowOf = (b, { logo, ...v }, now) => ({ id: "hibp-" + b.Name.toLowerCase().replace(/[^\w-]/g, "-"), org: v.org, org_key: normalOrg(v.org), country: v.country, date: v.date, started: v.started, started_kind: v.startedKind, status: v.status, ai: v.ai, grp: v.group, grp_status: v.groupStatus, summary: v.summary, sources: JSON.stringify(v.sources), logo, origin: "hibp", record: "HIBP-" + b.Name, rev: 0, changed: new Date(now).toISOString() });
/** The same attack in an entry from elsewhere. This list often comes months after the attack, so both of its days count. */
const twinOf = (row, others) => closest(others.filter((o) => {
  if (o.country !== row.country && o.country !== "ZZ" && row.country !== "ZZ") return false;
  const pairs = [[o.date, row.date], [o.date, row.started], [o.started, row.started]].filter(([a, b]) => a && b);
  return o.org_key === row.org_key ? pairs.some(([a, b]) => near(a, b)) : alike(o.org, row.org) && pairs.some(([a, b]) => Math.abs(Date.parse(a) - Date.parse(b)) <= 14 * 864e5);
}), row.started || row.date);
/**
 * One run: at most every six hours, or an hour after a failure. The whole list is compared in memory with what the
 * database holds and written in a few statements, because a run may ask the database only so many questions.
 */
export async function readHibp(env, { fetcher = fetch, now = Date.now(), smallest = SMALLEST } = {}) {
  const at = new Date(now).toISOString();
  await env.DB.prepare("INSERT OR IGNORE INTO feeds (name) VALUES (?)").bind(NAME).run();
  const state = await env.DB.prepare("SELECT cursor, fails FROM feeds WHERE name = ?").bind(NAME).first(); // cursor: when it was last tried
  if (state.cursor && now - Date.parse(state.cursor) < (state.fails ? 36e5 : EVERY) - 6e4) return "not due";
  const tally = {}, count = (k) => { tally[k] = (tally[k] || 0) + 1; };
  try {
    const res = await fetcher(LIST, { redirect: "manual", signal: AbortSignal.timeout(30_000), headers: { accept: "application/json", "user-agent": env.AGENT } });
    if (!res.ok) throw new Error(`Have I Been Pwned answered ${res.status}.`);
    const body = await res.text(); if (body.length > 12_000_000) throw new Error("Have I Been Pwned sent far more than usual.");
    const list = JSON.parse(body);
    if (!Array.isArray(list) || list.length < smallest) throw new Error("Have I Been Pwned sent far less than usual.");
    if (list.some((b) => !NAMED.test(b?.Name || "") || typeof b.Title !== "string" || typeof b.IsVerified !== "boolean" || !b.AddedDate)) throw new Error("Have I Been Pwned changed its shape.");

    const { results: ours } = await env.DB.prepare("SELECT * FROM incidents WHERE record LIKE 'HIBP-%'").all();
    const mine = new Map(ours.map((r) => [r.record, r])), named = new Set(list.map((b) => "HIBP-" + b.Name));
    const { results: linked } = await env.DB.prepare("SELECT sources FROM incidents WHERE origin != 'hibp' AND sources LIKE '%haveibeenpwned.com/Breach/%'").all();
    const known = new Set(linked.flatMap((r) => JSON.parse(r.sources).map((s) => s.url)));
    const leaving = ours.filter((r) => r.origin === "hibp" && !r.gone && !named.has(r.record)), rows = [], fresh = [];
    for (const b of list) {
      const { entry, skip } = toEntry(b, now), old = mine.get("HIBP-" + b.Name);
      if (!entry) { count(skip); if (old?.origin === "hibp" && !old.gone) leaving.push(old); continue; }
      const row = rowOf(b, entry, now);
      if (!old) { if (known.has(pageOf(b.Name))) count("listed already"); else fresh.push(row); continue; }
      if (old.origin !== "hibp" || old.gone === "person") { count("kept"); continue; } // a person's words and take-downs win
      row.sources = JSON.stringify(mergeSources(JSON.parse(row.sources), JSON.parse(old.sources).filter((s) => s.date))); // headlines found meanwhile, which carry a day, stay
      row.logo ||= old.logo;
      if (!old.gone && DATA.every((f) => old[f] === row[f])) { count("same"); continue; }
      rows.push(row); count("updated");
    }
    // Losing many at once looks like a fault there, not like corrections.
    if (leaving.length > MANY) throw new Error(`Have I Been Pwned withdrew ${leaving.length} entries at once.`);

    const work = [], months = [...rows, ...leaving, ...ours.filter((r) => rows.some((x) => x.record === r.record))].map((r) => r.date);
    if (fresh.length) {
      const first = new Date(Math.min(...fresh.map((r) => Date.parse(r.started || r.date))) - 45 * 864e5).toISOString().slice(0, 10);
      const { results: others } = await env.DB.prepare("SELECT * FROM incidents WHERE origin != 'hibp' AND gone != 'feed' AND date >= ?").bind(first).all();
      for (const row of fresh) {
        const twin = twinOf(row, others);
        if (!twin) { rows.push(row); months.push(row.date); count("added"); continue; }
        const sources = JSON.stringify(mergeSources(JSON.parse(twin.sources), JSON.parse(row.sources).slice(-1))), logo = twin.logo || row.logo;
        if (twin.gone || (sources === twin.sources && logo === twin.logo)) { count("listed already"); continue; }
        work.push(env.DB.prepare("UPDATE incidents SET sources = ?, logo = ?, rev = rev + 1, changed = ? WHERE id = ?").bind(sources, logo, at, twin.id));
        Object.assign(twin, { sources, logo }); months.push(twin.date); count("joined");
      }
    }
    for (let n = 0; n < rows.length; n += 200) work.push(env.DB.prepare(`INSERT INTO incidents (${COLUMNS.join(", ")}) SELECT ${COLUMNS.map((c) => `json_extract(value, '$.${c}')`).join(", ")} FROM json_each(?) WHERE true ON CONFLICT (id) DO UPDATE SET ${[...DATA, "org_key", "changed"].map((c) => `${c} = excluded.${c}`).join(", ")}, gone = '', rev = rev + 1`).bind(JSON.stringify(rows.slice(n, n + 200))));
    for (const r of leaving) { work.push(env.DB.prepare("UPDATE incidents SET gone = 'feed', rev = rev + 1, changed = ? WHERE id = ?").bind(at, r.id)); count("removed"); }
    await env.DB.batch([...work, env.DB.prepare("INSERT OR IGNORE INTO dirty (month) SELECT value FROM json_each(?)").bind(JSON.stringify([...new Set(months.map(monthOf))])), env.DB.prepare("UPDATE feeds SET cursor = ?1, ok_at = ?1, error = '', fails = 0 WHERE name = ?2").bind(at, NAME)]);
    return { tally };
  } catch (e) {
    await env.DB.prepare("UPDATE feeds SET cursor = ?, error = ?, fails = fails + 1 WHERE name = ?").bind(at, text(e.message, 200), NAME).run();
    return { tally, error: e.message };
  }
}
