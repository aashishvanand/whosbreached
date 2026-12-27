import { checkSuggestion, checkIncident, COUNTRIES } from "../public/validate.js";
import { HOST, REPO } from "../public/site.js";
import { copyLogo, dropLogo, findLogos, keepLogo, readLogo } from "./logo.js";
import { add, firstEntries, markDirty, publish as publishMonths, sameAttack, toIncident } from "./entries.js";
import { calendar, oldest } from "./ics.js";
import { ABOUT, countries, entries, iso, readFilters, search } from "./read.js";
import { TEXT, isCountry, llms, lost, markdown, openapi, page, robots, sitemap } from "./pages.js";
import { mcp } from "./mcp.js";
import { readFeed } from "./feed.js";
import { checkOutlet, readNews } from "./news.js";
import { setUp } from "./schema.js";

// Sources ask programs to say who they are and where to complain.
const AGENT = `WhosBreached/1.0 (+https://${HOST}; ${REPO})`;
const OTHER = /^(www\.whosbreached\.com|(www\.)?whosbreached\.app)$/; // our other addresses
const BODY_LIMIT = 8192, PER_DAY = 10, QUEUE_LIMIT = 500;
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store", ...headers } });
const no = (status, message, errors) => json({ message, errors }, status);
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

async function isReviewer(request, env) {
  if (!env.REVIEWER_KEY || env.REVIEWER_KEY.length < 24) return false; // no key set, no review
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") || "")?.[1] || "";
  const [a, b] = await Promise.all([sha(given), sha(env.REVIEWER_KEY)]);
  let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function readJson(request) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) return null; // a plain form on another site can't send this
  const reader = request.body?.getReader(); if (!reader) return null;
  const chunks = []; let size = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > BODY_LIMIT) { await reader.cancel(); return null; } chunks.push(value); }
  const all = new Uint8Array(size); let o = 0; for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  try { const v = JSON.parse(new TextDecoder().decode(all)); return v && typeof v === "object" ? v : null; } catch { return null; }
}

/** Counts a sender per day by a salted hash, so no IP address is stored. Returns false when over the limit. */
async function underLimit(request, env, kind, limit) {
  const today = new Date().toISOString().slice(0, 10);
  const who = hex(await sha(`${env.REVIEWER_KEY || ""}|${today}|${kind}|${request.headers.get("cf-connecting-ip") || "local"}`)).slice(0, 32);
  await env.DB.prepare("DELETE FROM senders WHERE day < ?").bind(today).run();
  const row = await env.DB.prepare("INSERT INTO senders (who, day, n) VALUES (?, ?, 1) ON CONFLICT (who) DO UPDATE SET n = n + 1 RETURNING n").bind(who, today).first();
  return row.n <= limit;
}

/** Cloudflare Turnstile. It is on once both of its keys are set; when it can't be asked, the suggestion waits. */
async function human(request, env, token) {
  if (!env.TURNSTILE_SECRET || !env.TURNSTILE_SITEKEY) return true;
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const res = await fetch(env.TURNSTILE_URL || "https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", signal: AbortSignal.timeout(8000), headers: { "content-type": "application/json" }, body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: token, remoteip: request.headers.get("cf-connecting-ip") || undefined }) });
    return (await res.json()).success === true;
  } catch { return false; }
}

async function suggest(request, env) {
  const body = await readJson(request);
  if (!body) return no(400, "The form didn't arrive in one piece. Try again.");
  if (body.website) return json({ ok: true });
  const { value, errors } = checkSuggestion(body);
  if (errors) return no(422, "Check the marked fields.", errors);
  if (!await underLimit(request, env, "suggest", PER_DAY)) return no(429, "That's the most suggestions for one day. Come back tomorrow.");
  if (!await human(request, env, body.turnstile)) return no(403, "The check for real visitors didn't pass. Wait for the box above the button to say you're through, then send it again.");
  const { n } = await env.DB.prepare("SELECT count(*) AS n FROM suggestions WHERE id NOT LIKE 'n-%'").first();
  if (n >= QUEUE_LIMIT) return no(503, "The review queue is full right now. Try again in a few days.");
  await env.DB.prepare("INSERT OR IGNORE INTO suggestions (id, body, at) VALUES (?, ?, ?)")
    .bind(crypto.randomUUID(), JSON.stringify(value), new Date().toISOString()).run();
  return json({ ok: true }, 201);
}

async function publish(request, env, id) {
  const body = await readJson(request);
  if (!body) return no(400, "The entry didn't arrive in one piece. Try again.");
  const { value, errors } = checkIncident(body);
  if (errors) return no(422, "Check the marked fields.", errors);
  if (!await env.DB.prepare("SELECT 1 FROM suggestions WHERE id = ?").bind(id).first()) return no(404, "Someone already dealt with this suggestion.");
  let logo = "", logoNote = "";
  try { logo = await keepLogo(env, id, await copyLogo(body.logoUrl, { agent: AGENT })); } catch (e) { logoNote = e.message; }
  await env.DB.batch([...add(env, id, value, { origin: "person", logo }), env.DB.prepare("DELETE FROM suggestions WHERE id = ?").bind(id)]);
  await publishMonths(env);
  return json({ ok: true, logo: logo ? "copied" : "missing", logoNote });
}

async function takeDown(env, id) {
  const row = await env.DB.prepare("SELECT date, logo FROM incidents WHERE id = ?").bind(id).first();
  if (!row) return no(404, "That entry is already gone.");
  await env.DB.batch([env.DB.prepare("UPDATE incidents SET gone = 'person', logo = '', rev = rev + 1, changed = ? WHERE id = ?").bind(new Date().toISOString(), id), ...markDirty(env, row.date)]);
  if (row.logo === "/logo/" + id) await dropLogo(env, id);
  await publishMonths(env);
  return json({ ok: true });
}

async function review(env) {
  const [{ results }, { results: outlets }, feed] = await Promise.all([
    env.DB.prepare("SELECT id, body, at FROM suggestions WHERE json_extract(body, '$.no') IS NULL ORDER BY at LIMIT 200").all(),
    env.DB.prepare("SELECT id, name, hosts, feed, active, ok_at AS checked, seen, error FROM outlets ORDER BY active DESC, name").all(),
    env.DB.prepare("SELECT ok_at, error, fails FROM feeds WHERE name = 'incident-details'").first()]);
  const suggestions = await Promise.all(results.map(async (r) => {
    const s = JSON.parse(r.body);
    return { ...s, id: r.id, at: r.at, same: (await sameAttack(env, s.org, s.country, s.date)).map((x) => ({ org: x.org, date: x.date, gone: x.gone })) };
  }));
  return json({ suggestions, outlets, feed: feed && { checked: feed.ok_at, error: feed.error, fails: feed.fails } });
}

/** Turns a suggestion down. A headline is remembered for a while, so the next outlet's story doesn't bring it back. */
async function reject(env, id) {
  await (id.startsWith("n-") ? env.DB.prepare("UPDATE suggestions SET body = json_set(body, '$.no', 1) WHERE id = ?") : env.DB.prepare("DELETE FROM suggestions WHERE id = ?")).bind(id).run();
  return json({ ok: true });
}

/** The list of trusted outlets: add one, change one, switch it on or off, or remove it. */
async function outlet(request, env, id, what) {
  if (what === "remove") { await env.DB.prepare("DELETE FROM outlets WHERE id = ?").bind(id).run(); return json({ ok: true }); }
  const body = await readJson(request); if (!body) return no(400, "The outlet didn't arrive in one piece. Try again.");
  if (what === "switch") { await env.DB.prepare("UPDATE outlets SET active = ?, error = '' WHERE id = ?").bind(body.active === true ? 1 : 0, id).run(); return json({ ok: true }); }
  const { value, errors } = checkOutlet(body);
  if (errors) return no(422, "Check the marked fields.", errors);
  const { n } = await env.DB.prepare("SELECT count(*) AS n FROM outlets").first();
  if (n >= 40) return no(409, "That's 40 outlets, the most the site reads. Remove one first.");
  if (await env.DB.prepare("SELECT 1 FROM outlets WHERE lower(name) = lower(?) OR (feed != '' AND feed = ?)").bind(value.name, value.feed).first()) return no(409, "That outlet is on the list already.");
  await env.DB.prepare("INSERT INTO outlets (id, name, hosts, feed) VALUES (?, ?, ?, ?)").bind(crypto.randomUUID(), value.name, value.hosts, value.feed).run();
  return json({ ok: true }, 201);
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Visitors read the copy in KV. A reviewer reads the database, so they see their own change at once. */
async function months(request, env, month) {
  if (request.headers.has("authorization") && await isReviewer(request, env)) {
    const { results } = await env.DB.prepare("SELECT * FROM incidents WHERE date >= ? AND date < ? AND gone = '' ORDER BY date DESC, org").bind(month + "-01", month + "-32").all();
    return json({ incidents: results.map(toIncident) });
  }
  const list = await env.DATA.get("month:" + month, { type: "stream", cacheTtl: 60 });
  return new Response(list || "[]", { headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "public, max-age=60" } });
}

/** Answers from the nearest cache when it can. `key` holds only what changes the answer, so odd addresses can't fill it. */
async function kept(ctx, key, make) {
  const at = new Request(`https://${HOST}/_kept/${key}`), found = await caches.default.match(at);
  if (found) return found;
  const res = await make();
  if (res.ok) ctx.waitUntil(caches.default.put(at, res.clone()));
  return res;
}
const plain = (body, type) => new Response(body, { headers: { ...TEXT, "content-type": type + "; charset=utf-8" } });

function subscribe(url, env, ctx, code) {
  const country = (code || url.searchParams.get("country") || "").toUpperCase(), cause = url.searchParams.get("cause") || "";
  if ((country && !COUNTRIES.includes(country)) || !["", "ai", "group"].includes(cause)) return no(400, "That calendar link isn't right. Copy a new one from the site.");
  return kept(ctx, `ics/${country || "all"}/${cause || "all"}`, async () => {
    const now = Date.now(), list = await entries(env, oldest(now), iso(now + 864e5));
    return new Response(calendar(list, { country, cause }, { now }), { headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'inline; filename="whos-breached.ics"', "x-content-type-options": "nosniff", "cache-control": "public, max-age=900" } });
  });
}

/** The open API and the agent tools: 60 requests a minute from one address. */
async function tooMany(request, env) { return env.API_LIMIT ? !(await env.API_LIMIT.limit({ key: request.headers.get("cf-connecting-ip") || "local" })).success : false; }
const open = (data, status = 200) => json(data, status, { "access-control-allow-origin": "*", "cache-control": status === 200 ? "public, max-age=60" : "no-store" });
async function api(url, env) {
  if (url.pathname === "/api/v1/countries") return open({ countries: await countries(env) });
  if (url.pathname !== "/api/v1/attacks") return open({ message: "There's nothing here. See /openapi.json." }, 404);
  const { value, error } = readFilters(Object.fromEntries(url.searchParams));
  return error ? open({ message: error }, 400) : open({ ...await search(env, value), about: ABOUT });
}

/** The pages with a short address: the home page, one a country (/sg), and the same for agents and calendars. */
function shortPage(request, url, env, ctx) {
  const [, path, ending] = /^\/([A-Za-z]{2}|index|calendar)?(\.md|\.ics)?$/.exec(url.pathname) || [null, null];
  if (path === null) return null;
  const short = path?.length === 2 ? path : "", code = short.toUpperCase();
  if (code === "UK") return Response.redirect(`${url.origin}/gb${ending || ""}${url.search}`, 301);
  if (short && !isCountry(code)) return null;
  if (short && short !== short.toLowerCase()) return Response.redirect(`${url.origin}/${short.toLowerCase()}${ending || ""}${url.search}`, 301);
  if (ending === ".ics") return path === "index" ? null : subscribe(url, env, ctx, code);
  if (path === "calendar") return null;
  if (ending === ".md" || (path !== "index" && /\btext\/markdown\b/.test(request.headers.get("accept") || ""))) return kept(ctx, `md/${code || "all"}`, async () => { const r = plain(await markdown(env, code), "text/markdown"); r.headers.set("vary", "accept"); return r; });
  if (path === "index" || ending) return path === "index" && !ending ? Response.redirect(`${url.origin}/`, 301) : null;
  return kept(ctx, `page/${code || "all"}`, () => page(request, env, code));
}

async function answer(request, env, ctx) {
  const url = new URL(request.url), { pathname } = url, method = request.method;
  if (method === "GET" || method === "HEAD") {
    if (OTHER.test(url.hostname)) return Response.redirect(`https://${HOST}${pathname}${url.search}`, 301);
    const short = await shortPage(request, url, env, ctx); if (short) return short;
    if (pathname === "/llms.txt") return plain(llms(), "text/plain");
    if (pathname === "/openapi.json") return plain(JSON.stringify(openapi()), "application/json");
    if (pathname === "/robots.txt") return plain(robots(), "text/plain");
    if (pathname === "/sitemap.xml") return plain(await sitemap(env), "application/xml");
    if (pathname.startsWith("/api/v1/")) return await tooMany(request, env) ? open({ message: "Too many requests. Wait a minute." }, 429) : api(url, env);
    if (pathname === "/api/calendar") return new Response(await env.DATA.get("index", { type: "stream", cacheTtl: 60 }) || '{"months":{},"checked":""}', { headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "public, max-age=60" } });
    const month = /^\/api\/calendar\/(.+)$/.exec(pathname)?.[1];
    if (month) return MONTH.test(month) ? months(request, env, month) : no(404, "No such month.");
    const logo = /^\/logo\/([\w-]{1,64})$/.exec(pathname)?.[1];
    if (logo) {
      const near = await caches.default.match(request); if (near) return near;
      const kept = await readLogo(env, logo);
      if (!kept) return no(404, "No such logo.");
      const res = new Response(kept.body, { headers: { "content-type": kept.type, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox", "cache-control": "public, max-age=86400" } });
      ctx.waitUntil(caches.default.put(request, res.clone()));
      return res;
    }
  }
  if (pathname === "/mcp") return await tooMany(request, env) ? no(429, "Too many requests. Wait a minute.") : mcp(request, env);
  if (method === "POST" && pathname === "/api/suggestions") return suggest(request, env);

  const act = /^\/api\/(review|incidents|outlets)\/([\w-]{1,64})\/(publish|reject|take-down|add|switch|remove)$/.exec(pathname);
  if (pathname === "/api/review" || act) {
    if (!await isReviewer(request, env)) return await underLimit(request, env, "key", 30) ? no(401, "That key isn't right.") : no(429, "Too many tries today.");
    if (method === "GET" && !act) return review(env);
    if (method === "POST" && act) {
      const [, kind, id, what] = act;
      if (kind === "review" && what === "publish") return publish(request, env, id);
      if (kind === "review" && what === "reject") return reject(env, id);
      if (kind === "outlets" && ["add", "switch", "remove"].includes(what)) return outlet(request, env, id, what);
      if (kind === "incidents" && what === "take-down") return takeDown(env, id);
    }
  }
  return method === "GET" && !pathname.startsWith("/api/") && /text\/html/.test(request.headers.get("accept") || "") ? lost() : no(404, "There's nothing here.");
}

export default {
  async fetch(request, env, ctx) {
    try { return await answer(request, env, ctx); }
    catch (e) {
      if (/no such table/i.test(e.message)) { await setUp(env); return no(503, "The site is just starting. Try again in a minute."); }
      console.error(e);
      return no(500, "Something broke on our side. Try again.");
    }
  },

  /** Runs by itself every few minutes. Each step stands alone, so one source being down doesn't stop the others. */
  async scheduled(event, env) {
    const e = { ...env, AGENT }, step = async (name, work) => { try { const r = await work(); console.log(name, JSON.stringify(r ?? "ok")); } catch (x) { console.error(name, x.message); } };
    await setUp(e);
    await step("first entries", () => firstEntries(e));
    await step("feed", () => readFeed(e));
    await step("news", () => readNews(e)); // after the feed, which knows more about each attack
    await step("publish", () => publishMonths(e)); // before the logos, so a slow picture never holds back news
    await step("logos", () => findLogos(e));
    await step("publish logos", () => publishMonths(e));
  },
};
