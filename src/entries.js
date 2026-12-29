// Writing entries to the database and publishing them to KV.
import { normalOrg, checkIncident } from "../public/validate.js";
import FIRST from "../data/incidents.json" with { type: "json" };

export const toIncident = (r) => ({
  id: r.id, org: r.org, country: r.country, date: r.date, started: r.started, startedKind: r.started_kind, status: r.status,
  ai: r.ai, group: r.grp, groupStatus: r.grp_status, summary: r.summary, sources: JSON.parse(r.sources), logo: /^(copy:|drop$)/.test(r.logo) ? "" : r.logo, // those two are notes to the Worker
  ...(r.record ? { record: r.record } : {}), ...(r.sector ? { sector: r.sector } : {}), ...(r.origin === "feed" ? { auto: true } : r.origin === "news" ? { headline: true } : {}), rev: r.rev, changed: r.changed,
});
export const monthOf = (date) => date.slice(0, 7);
export const markDirty = (env, ...dates) => [...new Set(dates.map(monthOf))].map((m) => env.DB.prepare("INSERT OR IGNORE INTO dirty (month) VALUES (?)").bind(m));

export const COLUMNS = ["id", "org", "org_key", "country", "date", "started", "started_kind", "status", "ai", "grp", "grp_status", "summary", "sources", "logo", "origin", "record", "rev", "changed"];
/** Statements that add one checked entry and mark its month for publishing. */
export function add(env, id, v, { origin, record = null, logo = "", now = Date.now() }) {
  const row = [id, v.org, normalOrg(v.org), v.country, v.date, v.started, v.startedKind, v.status, v.ai, v.group, v.groupStatus, v.summary, JSON.stringify(v.sources), logo, origin, record, 0, new Date(now).toISOString()];
  return [env.DB.prepare(`INSERT INTO incidents (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})`).bind(...row), ...markDirty(env, v.date)];
}

/**
 * The same organisation in the same country within 45 days counts as the same attack. Have I Been Pwned can list one
 * long after it happened, and a US register can be told late, so for their entries the day of the attack counts too.
 * With `started`, the day of the attack that is looked for, a notice from that time counts as well, however late the report.
 */
export const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 45 * 864e5;
export async function sameAttack(env, org, country, date, started = "") {
  const { results } = await env.DB.prepare("SELECT * FROM incidents WHERE org_key = ?1 AND (country = ?2 OR country = 'ZZ' OR ?2 = 'ZZ')").bind(normalOrg(org), country).all();
  return results.filter((r) => near(r.date, date) || (["hibp", "notice"].includes(r.origin) && r.started && near(r.started, date)) || (r.origin === "notice" && started && near(r.started || r.date, started)));
}

/** How many days a report lies from an entry: from the day it was reported or the day it happened, whichever is nearer. */
const apart = (r, dates) => Math.min(...[r.date, r.started].filter(Boolean).flatMap((d) => dates.filter(Boolean).map((x) => Math.abs(Date.parse(d) - Date.parse(x)))));
/** One organisation can be attacked twice in a month: of several entries, the one nearest in time. */
export const closest = (rows, ...dates) => rows.reduce((best, r) => !best || apart(r, dates) < apart(best, dates) ? r : best, undefined);

/** "Casio" and "Casio Computer", "KFC Japan" and "KFC Holdings Japan": one name's words all stand in the other, in order. */
export function alike(a, b) {
  const words = (s) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’.]/g, "").replace(/&/g, " and ").split(/[^\p{L}\p{N}]+/u).filter((w) => w && !/^(the|inc|ltd|limited|plc|llc|corp|corporation|group|ag|sa|gmbh|co|company)$/.test(w));
  let [x, y] = [words(a), words(b)]; if (x.length > y.length) [x, y] = [y, x];
  if (!x.length || x[0] !== y[0] || x.join("").length < 4 || /^(city|university|port|bank|ministry|department|state|county|house|board)$/.test(x.join(""))) return false;
  let n = 0; for (const w of y) if (w === x[n]) n++;
  return n === x.length;
}
/**
 * The same attack under a slightly different name: only between a headline or a register's notice and another source, and
 * only within 14 days. For a notice the day of the attack counts too, as above.
 */
export async function nearlySame(env, org, country, date, where = "", started = "") {
  const around = (day) => [-14, 14].map((n) => new Date(Date.parse(day) + n * 864e5).toISOString().slice(0, 10));
  const { results } = await env.DB.prepare(`SELECT * FROM incidents WHERE (date BETWEEN ?1 AND ?2 OR (origin = 'notice' AND (started BETWEEN ?1 AND ?2 OR CASE started WHEN '' THEN date ELSE started END BETWEEN ?3 AND ?4))) ${where}`).bind(...around(date), ...around(started || date)).all();
  return results.filter((r) => (r.country === country || r.country === "ZZ" || country === "ZZ") && alike(r.org, org));
}

/** What we call the US registers in a link. A reader that renews an entry's links knows by this name that another one added it. */
export const REGISTERS = { HHS: "US health department (HHS)", WA: "Washington State Attorney General", HI: "Hawaii Office of Consumer Protection" };
export const isRegister = (s) => Object.values(REGISTERS).includes(s.name);

/** Puts the hand-checked first entries in, once, on an empty site. */
export async function firstEntries(env) {
  if (await env.DB.prepare("SELECT 1 FROM incidents LIMIT 1").first()) return;
  await env.DB.batch(FIRST.flatMap((i) => {
    const { value, errors } = checkIncident(i);
    if (errors) throw new Error(`${i.id}: ${JSON.stringify(errors)}`);
    return add(env, i.id, value, { origin: "person", logo: i.logo || "" });
  }));
}

/**
 * Rewrites the published copy of every month that changed. The database is the source, so a write that is lost or
 * lands late is put right by the next run. A month that KV didn't accept goes back on the list.
 */
export async function publish(env) {
  let done = 0;
  for (let n = 0; n < 8; n++) { // forty months at a time, so that years of history go out in one run and with few questions
    const { results } = await env.DB.prepare("SELECT month FROM dirty ORDER BY month DESC LIMIT 40").all(); if (!results.length) break;
    const some = results.map((r) => r.month), list = JSON.stringify(some);
    await env.DB.prepare("DELETE FROM dirty WHERE month IN (SELECT value FROM json_each(?))").bind(list).run(); // first, so a change made meanwhile marks it again
    try {
      const { results: rows } = await env.DB.prepare("SELECT i.*, s.sector FROM incidents i LEFT JOIN sectors s ON s.record = i.record WHERE substr(date, 1, 7) IN (SELECT value FROM json_each(?)) AND gone = '' ORDER BY date DESC, org").bind(list).all();
      const byMonth = new Map(some.map((m) => [m, []])); for (const r of rows) byMonth.get(monthOf(r.date)).push(toIncident(r));
      await Promise.all([...byMonth].map(([m, l]) => env.DATA.put("month:" + m, JSON.stringify(l))));
    } catch (e) { await env.DB.batch(markDirty(env, ...some)); throw e; }
    done += some.length;
  }
  const [{ results: months }, { results: places }, feed] = await Promise.all([
    env.DB.prepare("SELECT substr(date, 1, 7) AS month, count(*) AS n FROM incidents WHERE gone = '' GROUP BY 1 ORDER BY 1").all(),
    env.DB.prepare("SELECT country, count(*) AS n FROM incidents WHERE gone = '' GROUP BY 1 ORDER BY 1").all(),
    env.DB.prepare("SELECT ok_at, error FROM feeds WHERE name = 'incident-details'").first(),
  ]);
  const index = JSON.stringify({ months: Object.fromEntries(months.map((m) => [m.month, m.n])), countries: Object.fromEntries(places.map((p) => [p.country, p.n])), checked: feed?.ok_at || "" });
  if (index !== await env.DATA.get("index")) await env.DATA.put("index", index);
  return done;
}
