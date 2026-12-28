// Tells the owner by email that a reader's report has arrived, or that a source has stopped or works again. It is off
// until the Worker has the secret ALERT_TO, so no address stands in this public repository. What readers wrote stays in
// the review command: the message only names the organisation.
import { text } from "../public/validate.js";
import { HOST, NAME } from "../public/site.js";
import { countryName } from "./read.js";

const HOUR = 36e5, SHOWN = 10;
const LISTS = { "incident-details": ["Incident Details", 2 * HOUR], hibp: ["Have I Been Pwned", 12 * HOUR] }; // how long a list may fail before it counts as down
const some = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const when = (at) => at ? `${at.slice(0, 16).replace("T", " ")} UTC` : "never";

/**
 * The sources that have failed for longer than a hiccup: {key: [name, why, last good check]}. An outlet that never
 * worked has no last good check, so `first` keeps since when it has been failing.
 */
export async function broken(env, now = Date.now(), first = {}) {
  const down = {}, late = (at, most) => !at || now - Date.parse(at) > most;
  const { results: feeds } = await env.DB.prepare("SELECT name, ok_at, error, fails FROM feeds WHERE error != ''").all();
  for (const f of feeds) if (LISTS[f.name] && late(f.ok_at, LISTS[f.name][1]) && (f.ok_at || f.fails >= 4)) down[f.name] = [LISTS[f.name][0], f.error, f.ok_at];
  const { results: outlets } = await env.DB.prepare("SELECT id, name, feed, ok_at, error FROM outlets WHERE active = 1 AND error != '' ORDER BY name").all();
  for (const id of Object.keys(first)) if (!outlets.some((o) => o.id === id && !o.ok_at)) delete first[id];
  for (const o of outlets) if (late(o.ok_at || (first[o.id] ??= new Date(now).toISOString()), 24 * HOUR)) down[o.feed ? "outlet:" + o.id : "gdelt"] ??= [o.feed ? o.name : "GDELT, for the outlets without a feed of their own", o.error, o.ok_at];
  return down;
}

/** Of the sources that were down, those that work again. An outlet that was paused, removed or not read since isn't one. */
async function working(env, keys, now) {
  const { results } = await env.DB.prepare("SELECT id, feed, ok_at FROM outlets WHERE active = 1 AND error = ''").all();
  const good = new Set(results.filter((o) => now - Date.parse(o.ok_at) <= 24 * HOUR).map((o) => o.feed ? "outlet:" + o.id : "gdelt"));
  return keys.filter((k) => LISTS[k] || good.has(k));
}

/** One run: at most one message, and only about what wasn't told before. What couldn't be sent is tried again. */
export async function alertOwner(env, { now = Date.now() } = {}) {
  if (!env.ALERTS || !env.ALERT_TO) return "off";
  const state = await env.DB.prepare("SELECT cursor FROM feeds WHERE name = 'alerts'").first();
  let told = { last: "", down: {}, first: {} }; try { told = { ...told, ...JSON.parse(state.cursor) }; } catch {}
  // A minute's grace, so that a report being written right now isn't jumped over.
  const { results: reports } = await env.DB.prepare("SELECT id, body, at FROM suggestions WHERE id NOT LIKE 'n-%' AND at > ? AND at <= ? ORDER BY at").bind(told.last, new Date(now - 6e4).toISOString()).all();
  const first = { ...told.first }, down = await broken(env, now, first), fresh = Object.keys(down).filter((k) => !told.down[k]);
  const left = Object.keys(told.down).filter((k) => !down[k]), back = left.length ? await working(env, left, now) : [];
  if (!reports.length && !fresh.length && !back.length) {
    if (JSON.stringify(first) !== JSON.stringify(told.first)) await env.DB.prepare("INSERT INTO feeds (name, cursor) VALUES ('alerts', ?1) ON CONFLICT (name) DO UPDATE SET cursor = ?1").bind(JSON.stringify({ ...told, first })).run();
    return "nothing new";
  }

  const lines = [], title = [];
  if (reports.length) {
    const list = reports.map((r) => ({ ...JSON.parse(r.body), fix: r.id.startsWith("c-") }));
    title.push(some(reports.length, "new report"));
    lines.push(`${some(reports.length, "report")} from readers. Nothing in ${reports.length === 1 ? "it" : "them"} is public.`, "");
    for (const r of list.slice(0, SHOWN)) lines.push(r.fix ? `- Mistake in an entry: ${text(r.org, 100)}, ${r.date}${r.ours ? ", from someone who says they work there" : ""}` : `- Missing attack: ${text(r.org, 100)}, ${countryName(r.country)}, ${r.date}`);
    if (list.length > SHOWN) lines.push(`- and ${list.length - SHOWN} more`);
    const { n } = await env.DB.prepare("SELECT count(*) AS n FROM suggestions WHERE id LIKE 'n-%' AND json_extract(body, '$.no') IS NULL").first();
    lines.push("", `To read and settle them, run this in the project's folder on your computer: npm run review${n ? `. ${some(n, "headline")} ${n === 1 ? "waits" : "wait"} there too.` : ""}`, "");
  }
  if (fresh.length) {
    title.push(`${some(fresh.length, "source")} not coming in`);
    lines.push("Not coming in:", "", ...fresh.slice(0, SHOWN).map((k) => `- ${down[k][0]}: ${down[k][1]} Last good check: ${when(down[k][2])}`), ...(fresh.length > SHOWN ? [`- and ${fresh.length - SHOWN} more`] : []), "", "The calendar stays as it was, and every update tries again. You'll hear when it works again.", "");
  }
  if (back.length) { title.push(`${some(back.length, "source")} back`); lines.push(`Working again: ${back.slice(0, SHOWN).map((k) => told.down[k]).join(", ")}.`, ""); }

  const keep = (cursor, error) => env.DB.prepare("INSERT INTO feeds (name, cursor, ok_at, error) VALUES ('alerts', ?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET cursor = ?1, error = ?3, ok_at = CASE ?3 WHEN '' THEN ?2 ELSE ok_at END").bind(cursor, error ? "" : new Date(now).toISOString(), error).run();
  try { await env.ALERTS.send({ from: { email: `alerts@${HOST}`, name: NAME }, to: env.ALERT_TO.trim(), subject: `${NAME}: ${title.join(", ")}`, text: lines.join("\n").trim() + "\n" }); }
  catch (e) { await keep(JSON.stringify({ ...told, first }), text(`${e.code || ""} ${e.message}`, 200)); throw e; } // npm run review shows it
  await keep(JSON.stringify({ last: reports.at(-1)?.at || told.last, down: Object.fromEntries(Object.entries(down).map(([k, d]) => [k, d[0]])), first }), "");
  return title.join(", ");
}
