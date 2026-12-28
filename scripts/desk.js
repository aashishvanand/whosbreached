// What a reviewer can do. Every write goes to the database and marks the month, and the site's next update, within 15
// minutes, shows it. Nothing here can be reached from the web.
import { checkIncident, normalOrg, text } from "../public/validate.js";
import { add, markDirty, nearlySame, sameAttack } from "../src/entries.js";
import { copyLogo, placeLogo } from "../src/logo.js";
import { checkOutlet } from "../src/news.js";

const MOST_OUTLETS = 250;
const all = async (env, sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results;

/** How the updates are doing, and what waits. */
export async function overview(env) {
  const [row] = await all(env, `SELECT (SELECT json_group_array(json_object('name', name, 'ok_at', ok_at, 'error', error)) FROM feeds WHERE name NOT IN ('outlets', 'incident-details-again')) AS feeds,
    (SELECT json_group_array(json_object('name', name, 'error', error)) FROM outlets WHERE active = 1 AND error != '') AS broken,
    (SELECT json_group_array(json_object('id', id, 'at', at, 'body', body)) FROM (SELECT * FROM suggestions WHERE json_extract(body, '$.no') IS NULL ORDER BY id LIKE 'n-%', id NOT LIKE 'c-%', at LIMIT 200)) AS waiting`);
  return { feeds: JSON.parse(row.feeds), broken: JSON.parse(row.broken), waiting: JSON.parse(row.waiting).map((w) => ({ ...JSON.parse(w.body), id: w.id, at: w.at })) };
}
/** Entries that may be the same attack, the taken-down ones too. */
export async function repeats(env, v) {
  const found = [...await sameAttack(env, v.org, v.country, v.date), ...await nearlySame(env, v.org, v.country, v.date)];
  return [...new Map(found.map((r) => [r.id, r])).values()];
}

/** Checks a logo address before it is stored, so a wrong one is noticed now and not by the site later. */
export async function checkLogo(address, options) {
  if (!address) return { logo: "" };
  const logo = placeLogo(address);
  if (!logo) return { logo: "", problem: "That isn't a public https address." };
  try { await copyLogo(address, options); return { logo }; } catch (e) { return { logo: "", problem: e.message }; }
}

/** Publishes an entry, from a report (`from` is its id) or written by hand. */
export async function publish(env, input, { from = null, logo = "", now = Date.now() } = {}) {
  const { value, errors } = checkIncident(input, now);
  if (errors) return { errors };
  const id = from || crypto.randomUUID();
  await env.DB.batch([...add(env, id, value, { origin: "person", logo, now }), ...(from ? [env.DB.prepare("DELETE FROM suggestions WHERE id = ?").bind(from)] : [])]);
  return { id, value };
}
/** One entry that shows on the site, in the form that `correct` takes back. */
export async function entry(env, id) {
  const r = await env.DB.prepare("SELECT * FROM incidents WHERE id = ? AND gone = ''").bind(id).first();
  return r && { rev: r.rev, id: r.id, org: r.org, country: r.country, date: r.date, started: r.started, startedKind: r.started_kind, status: r.status, ai: r.ai, group: r.grp, groupStatus: r.grp_status, summary: r.summary, sources: JSON.parse(r.sources), logo: r.logo };
}
/**
 * Rewrites an entry. From then on it counts as written by hand, so no source changes it back. `from` is the report it
 * settles. When the entry changed or left the site since `was` was read, nothing is saved and the report stays.
 */
export async function correct(env, was, input, { from = null, now = Date.now() } = {}) {
  const { value: v, errors } = checkIncident(input, now);
  if (errors) return { errors };
  const missed = { errors: { entry: "The entry changed or left the site while you were writing, so nothing was saved. Look at it again." } };
  if ((await entry(env, was.id))?.rev !== was.rev) return missed;
  const at = new Date(now).toISOString(), saved = "FROM incidents WHERE id = ? AND rev = ? AND changed = ? AND origin = 'person' AND gone = ''", mark = [was.id, was.rev + 1, at];
  await env.DB.batch([env.DB.prepare("UPDATE incidents SET org = ?, org_key = ?, country = ?, date = ?, started = ?, started_kind = ?, status = ?, ai = ?, grp = ?, grp_status = ?, summary = ?, sources = ?, origin = 'person', rev = rev + 1, changed = ? WHERE id = ? AND rev = ? AND gone = ''")
    .bind(v.org, normalOrg(v.org), v.country, v.date, v.started, v.startedKind, v.status, v.ai, v.group, v.groupStatus, v.summary, JSON.stringify(v.sources), at, was.id, was.rev),
  ...markDirty(env, was.date, v.date), ...(from ? [env.DB.prepare(`DELETE FROM suggestions WHERE id = ? AND EXISTS (SELECT 1 ${saved})`).bind(from, ...mark)] : [])]);
  return await env.DB.prepare(`SELECT 1 ${saved}`).bind(...mark).first() ? { value: v } : missed; // it can still change in between
}
/** Turns a report down. A headline is remembered for a while, so the next outlet's story doesn't bring it back. */
export const reject = (env, id) => (id.startsWith("n-") ? env.DB.prepare("UPDATE suggestions SET body = json_set(body, '$.no', 1) WHERE id = ?") : env.DB.prepare("DELETE FROM suggestions WHERE id = ?")).bind(id).run();

/** Entries on the site by id, or by part of the name, newest first. */
export const find = (env, q) => all(env, "SELECT id, org, country, date, origin, logo FROM incidents WHERE gone = '' AND (id = ?1 OR instr(lower(org), lower(?1)) > 0) ORDER BY date DESC LIMIT 20", text(q, 100));
/** Takes an entry down for good: no source can bring it back. A copied logo is deleted by the next update. */
export const takeDown = (env, row, now = Date.now()) => env.DB.batch([
  env.DB.prepare("UPDATE incidents SET gone = 'person', logo = ?, rev = rev + 1, changed = ? WHERE id = ?").bind(row.logo === "/logo/" + row.id ? "drop" : "", new Date(now).toISOString(), row.id), ...markDirty(env, row.date)]);

export const outlets = (env) => all(env, "SELECT id, name, hosts, feed, active, ok_at, seen, error FROM outlets ORDER BY active DESC, name");
export async function addOutlet(env, input) {
  const { value, errors } = checkOutlet(input); if (errors) return { errors };
  const list = await outlets(env);
  if (list.length >= MOST_OUTLETS) return { errors: { name: `That's ${MOST_OUTLETS} outlets, the most the site reads. Remove one first.` } };
  if (list.some((o) => o.name.toLowerCase() === value.name.toLowerCase() || (value.feed && o.feed === value.feed))) return { errors: { name: "That outlet is on the list already." } };
  await env.DB.prepare("INSERT INTO outlets (id, name, hosts, feed) VALUES (?, ?, ?, ?)").bind(crypto.randomUUID(), value.name, value.hosts, value.feed).run();
  return { value };
}
export const switchOutlet = (env, id, on) => env.DB.prepare("UPDATE outlets SET active = ?, error = '' WHERE id = ?").bind(on ? 1 : 0, id).run();
export const removeOutlet = (env, id) => env.DB.prepare("DELETE FROM outlets WHERE id = ?").bind(id).run();
