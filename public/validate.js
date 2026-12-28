// Shared by the browser and the Worker. Everything here treats its input as hostile.
export const KINDS = ["attack", "detected"]; // what an earlier day was, when it is known
export const STATUSES = ["confirmed", "verified", "reported", "claimed", "denied"]; // verified: Have I Been Pwned checked the data
export const LEVELS = ["none", "claimed", "confirmed"];

// ISO 3166-1 alpha-2 codes, plus XK (Kosovo). Names come from Intl.DisplayNames.
export const COUNTRIES = ("AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BM BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CK CL CM CN CO CR CU CV CW CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MQ MR MS MT MU MV MW MX MY MZ NA NC NE NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VG VI VN VU WS XK YE YT ZA ZM ZW").split(" ");

const TRACKING = /^(utm_|fbclid$|gclid$|dclid$|msclkid$|mc_|igshid$|_hs|ref_src$|cmpid$)/i;

/** One line of plain text: no control or direction-changing characters, spaces collapsed. */
export function text(value, max) {
  if (typeof value !== "string") return "";
  const clean = value.normalize("NFC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ").trim();
  return Array.from(clean).slice(0, max).join("");
}

/**
 * A public https address on a named host, or null.
 * Refuses other schemes, sign-in details, odd ports, bare IP addresses and internal names.
 */
export function publicUrl(value) {
  if (typeof value !== "string" || value.length > 600) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null; // also refuses [IPv6]
  if (/^[\d.]+$/.test(host)) return null;                      // URL() turns 0x7f.1 and 2130706433 into dotted form
  if (/(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|invalid|example|onion|arpa)$/.test(host)) return null;
  if (/(^|\.)(nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me)$/.test(host)) return null;
  for (const key of [...url.searchParams.keys()]) if (TRACKING.test(key)) url.searchParams.delete(key);
  url.hash = "";
  return url.href;
}

/** A logo that a trusted site hosts itself, so it needs no copy here. The page's security policy names the same two sites. */
export const LOGO_HOSTS = ["logos.haveibeenpwned.com", "upload.wikimedia.org"];
export function hostedLogo(value) {
  const url = publicUrl(value); if (!url) return "";
  const { hostname, pathname, search } = new URL(url);
  return LOGO_HOSTS.includes(hostname) && !search && /^\/[\w./%()',!&+-]+\.(png|jpe?g|webp|gif)$/i.test(pathname) ? url : "";
}

/** YYYY-MM-DD that is a real day, not before 2000 and not after `today`. */
export function day(value, today) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value + "T00:00:00Z");
  if (Number.isNaN(+d) || d.toISOString().slice(0, 10) !== value) return null;
  return value >= "2000-01-01" && value <= today ? value : null;
}

/** The latest date anywhere on Earth, so nobody in Kiribati or Singapore is told that today is in the future. */
export const latestDay = (now = Date.now()) => new Date(now + 14 * 3600e3).toISOString().slice(0, 10);

export const normalOrg = (org) => org.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/\b(the|inc|ltd|limited|plc|llc|corp|corporation|group|ag|sa|gmbh|co|company)\b/g, "").replace(/[^\p{L}\p{N}]/gu, "");

/** The day the attack happened or was noticed, when the article gives one. It can't be after the day it was reported. */
function begin(i, date, errors) {
  if (!i.started) return { started: "", startedKind: "" };
  const started = day(i.started, date || "9999");
  if (!started) errors.started = "Enter a real date that is not after the day it was reported.";
  return { started: started || "", startedKind: KINDS.includes(i.startedKind) ? i.startedKind : "attack" };
}

/** Checks a public suggestion. Returns {value} or {errors: {field: message}}. */
export function checkSuggestion(input, now = Date.now()) {
  const i = input && typeof input === "object" ? input : {};
  const errors = {};
  const org = text(i.org, 100);
  if (org.length < 2) errors.org = "Enter the name of the company or public body.";
  const country = COUNTRIES.includes(i.country) ? i.country : null;
  if (!country) errors.country = "Pick a country.";
  const date = day(i.date, latestDay(now));
  if (!date) errors.date = "Enter a real date that is not in the future.";
  const began = begin(i, date, errors);
  const news = publicUrl(i.news);
  if (!news) errors.news = "Paste the full address of a news article, starting with https://";
  const logoUrl = publicUrl(i.logoUrl);
  if (!logoUrl) errors.logoUrl = "Paste the full address of the logo image, starting with https://";
  const summary = text(i.summary, 300);
  if (summary.length < 15) errors.summary = "Say in a sentence what happened.";
  const ai = i.ai === true;
  const group = text(i.group, 60);
  if (Object.keys(errors).length) return { errors };
  return { value: { org, country, date, ...began, news, logoUrl, summary, ai, group } };
}

/** What may be wrong with an entry that is on the calendar. The page shows these in this order. */
export const PROBLEMS = { "not-us": "It didn't happen, or it was another organisation", facts: "Something in it is wrong", news: "It is out of date: more is known now", other: "Something else" };
/** Checks a report about an entry that is on the calendar. */
export function checkCorrection(input) {
  const i = input && typeof input === "object" ? input : {}, errors = {};
  const entry = typeof i.entry === "string" && /^[\w-]{1,80}$/.test(i.entry) ? i.entry : "";
  if (!entry) errors.entry = "Pick the entry on the calendar first.";
  const problem = Object.hasOwn(PROBLEMS, i.problem) ? i.problem : "";
  if (!problem) errors.problem = "Pick what is wrong.";
  const about = text(i.about, 1000);
  if (about.length < 15) errors.about = "Say in a sentence what is wrong and what is right.";
  const proof = i.proof ? publicUrl(i.proof) : "";
  if (proof === null) errors.proof = "Paste the full address of the page, starting with https://, or leave this empty.";
  const email = text(i.email, 200);
  if (email && !/^[^\s@<>"',;:()\\]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(email)) errors.email = "Check the email address, or leave this empty.";
  return Object.keys(errors).length ? { errors } : { value: { entry, problem, about, proof, email, ours: i.ours === true } };
}

/** Checks an entry as a reviewer publishes it. */
export function checkIncident(input, now = Date.now()) {
  const i = input && typeof input === "object" ? input : {};
  const errors = {};
  const pick = (list, v, field, msg) => { if (!list.includes(v)) errors[field] = msg; return v; };
  const v = {
    org: text(i.org, 100),
    country: pick([...COUNTRIES, "ZZ"], i.country, "country", "Pick a country."), // ZZ: the source names none, or many
    date: day(i.date, latestDay(now)),
    status: pick(STATUSES, i.status, "status", "Say how sure the source is."),
    ai: pick(LEVELS, i.ai, "ai", "Say whether AI was used."),
    group: text(i.group, 60),
    groupStatus: pick(LEVELS, i.groupStatus, "groupStatus", "Say how the group is known."),
    summary: text(i.summary, 500),
    sources: (Array.isArray(i.sources) ? i.sources : []).slice(0, 5)
      .map((s) => ({ url: publicUrl(s?.url), name: text(s?.name, 60), date: day(s?.date, latestDay(now)) }))
      .filter((s) => s.url),
  };
  if (v.org.length < 2) errors.org = "Enter a name.";
  if (!v.date) errors.date = "Enter a real date.";
  Object.assign(v, begin(i, v.date, errors));
  if (v.summary.length < 15) errors.summary = "Say what happened.";
  if (!v.sources.length) errors.sources = "An entry needs a news article.";
  if (v.group && v.groupStatus === "none") errors.groupStatus = "Say whether the group claimed it or was confirmed.";
  if (!v.group) v.groupStatus = "none";
  for (const s of v.sources) s.name ||= new URL(s.url).hostname.replace(/^www\./, "");
  return Object.keys(errors).length ? { errors } : { value: v };
}
