import { checkCorrection, checkSuggestion, COUNTRIES } from "../public/validate.js";
import { HOST, REPO } from "../public/site.js";
import { findLogos, readLogo, settleLogos } from "./logo.js";
import { alertOwner } from "./alert.js";
import { firstEntries, publish } from "./entries.js";
import { calendar, oldest } from "./ics.js";
import { ABOUT, countries, entries, iso, readFilters, search } from "./read.js";
import { TEXT, isCountry, llms, lost, markdown, openapi, page, recent, robots, shareImage, sitemap } from "./pages.js";
import { mcp } from "./mcp.js";
import { readFeed } from "./feed.js";
import { readHibp } from "./hibp.js";
import { readNews } from "./news.js";
import { readNotices } from "./notices.js";
import { setUp } from "./schema.js";

// Sources ask programs to say who they are and where to complain.
const AGENT = `WhosBreached/1.0 (+https://${HOST}; ${REPO})`;
const OTHER = /^(www\.whosbreached\.com|(www\.)?whosbreached\.app)$/; // our other addresses
const BODY_LIMIT = 8192, PER_DAY = 10, PER_DAY_WIDE = 30, QUEUE_LIMIT = 500;
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "no-store", ...headers } });
const no = (status, message, errors) => json({ message, errors }, status);
const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (s) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

async function readJson(request) {
  if (!/^application\/json\b/i.test(request.headers.get("content-type") || "")) return null; // a plain form on another site can't send this
  const reader = request.body?.getReader(); if (!reader) return null;
  const chunks = []; let size = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > BODY_LIMIT) { await reader.cancel(); return null; } chunks.push(value); }
  const all = new Uint8Array(size); let o = 0; for (const c of chunks) { all.set(c, o); o += c.byteLength; }
  try { const v = JSON.parse(new TextDecoder().decode(all)); return v && typeof v === "object" ? v : null; } catch { return null; }
}

/**
 * Who is asking. One home or server gets a whole /64 of IPv6 addresses, so all of those count as one sender. `parts` = 3
 * gives the /48 around it: the 65,536 such networks that anyone can get for free.
 */
export function sender(request, parts = 4) {
  const ip = request.headers.get("cf-connecting-ip") || "local";
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.toLowerCase().split("::"), a = head ? head.split(":") : [], b = tail ? tail.split(":") : [];
  const all = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill("0"), ...b];
  return all.slice(0, parts).map((x) => x.replace(/^0+(?=.)/, "")).join(":") + `::/${parts * 16}`;
}
/** Counts a sender per day by a salted hash, so no IP address is stored. Returns false when over the limit, and then writes nothing. */
async function underLimit(env, kind, from, limit) {
  const today = new Date().toISOString().slice(0, 10);
  const who = hex(await sha(`${env.REVIEWER_KEY || ""}|${today}|${kind}|${from}`)).slice(0, 32);
  return !!await env.DB.prepare("INSERT INTO senders (who, day, n) VALUES (?1, ?2, 1) ON CONFLICT (who) DO UPDATE SET n = n + 1 WHERE n < ?3 RETURNING n").bind(who, today, limit).first();
}
/** The daily limit of one sender, and for IPv6 a wider one for the network around it. */
async function mayReport(request, env, kind) {
  const near = sender(request), wide = sender(request, 3);
  return await underLimit(env, kind, near, PER_DAY) && (wide === near || await underLimit(env, kind, wide, PER_DAY_WIDE));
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

/** Takes what a reader sent. `kind` is a missing attack or a correction. Each has its own daily limit and its own queue, so a flood of one can't shut out the other. The database is asked last, so what a script sends costs next to nothing. */
async function receive(request, env, kind) {
  if (env.REPORT_LIMIT && !(await env.REPORT_LIMIT.limit({ key: sender(request) })).success) return no(429, "That was a lot at once. Wait a minute, then send it again.");
  const fix = kind === "correct", body = await readJson(request);
  if (!body) return no(400, "The form didn't arrive in one piece. Try again.");
  if (body.website) return json({ ok: true });
  const { value, errors } = fix ? checkCorrection(body) : checkSuggestion(body);
  if (errors) return no(422, "Check the marked fields.", errors);
  if (!await human(request, env, body.turnstile)) return no(403, "The check for real visitors didn't pass. Wait for the box above the button to say you're through, then send it again.");
  if (!await mayReport(request, env, kind)) return no(429, "That's the most reports for one day. Come back tomorrow.");
  if (fix) {
    const entry = await env.DB.prepare("SELECT org, date FROM incidents WHERE id = ? AND gone = ''").bind(value.entry).first();
    if (!entry) return no(404, "That entry isn't on the calendar any more.");
    Object.assign(value, entry);
  }
  const { n } = await env.DB.prepare(`SELECT count(*) AS n FROM suggestions WHERE id ${fix ? "LIKE 'c-%'" : "NOT LIKE 'n-%' AND id NOT LIKE 'c-%'"}`).first();
  if (n >= QUEUE_LIMIT) return no(503, "The review queue is full right now. Try again in a few days.");
  await env.DB.prepare("INSERT OR IGNORE INTO suggestions (id, body, at) VALUES (?, ?, ?)")
    .bind((fix ? "c-" : "") + crypto.randomUUID(), JSON.stringify(value), new Date().toISOString()).run();
  return json({ ok: true }, 201);
}

/** Visitors read the copy in KV. Nothing on the site can change an entry: that takes the owner's Cloudflare login (scripts/review.mjs). */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
async function months(env, month) {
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
async function tooMany(request, env) { return env.API_LIMIT ? !(await env.API_LIMIT.limit({ key: sender(request) })).success : false; }
const open = (data, status = 200) => json(data, status, { "access-control-allow-origin": "*", "cache-control": status === 200 ? "public, max-age=60" : "no-store" });
async function api(url, env) {
  if (url.pathname === "/api/v1/countries") return open({ countries: await countries(env) });
  if (url.pathname !== "/api/v1/attacks") return open({ message: "There's nothing here. See /openapi.json." }, 404);
  const { value, error } = readFilters(Object.fromEntries(url.searchParams));
  return error ? open({ message: error }, 400) : open({ ...await search(env, value), about: ABOUT });
}

/**
 * Where the home page sends a visitor: to their own country's page, when it has something to show. Only a browser that
 * is opening the page says "navigate", so search engines, link previews and programs keep getting the whole list.
 */
async function homeCountry(request, env) {
  if (request.headers.get("sec-fetch-mode") !== "navigate") return "";
  const code = request.cf?.country || ""; // where Cloudflare sees the connection come from; it isn't stored
  return isCountry(code) && (await recent(env, code)).length ? code.toLowerCase() : "";
}
/**
 * The pages with a short address: the home page, everything (/all), one a country (/sg), one a month (/2016-05), and
 * the same for agents and calendars.
 */
async function shortPage(request, url, env, ctx) {
  const [, path, ending] = /^\/([A-Za-z]{2}|index|calendar|all|\d{4}-\d\d)?(\.md|\.ics)?$/.exec(url.pathname) || [null, null];
  if (path === null) return null;
  if (path === "all" || /^\d/.test(path || "")) {
    if (ending || (path !== "all" && (!MONTH.test(path) || !(await env.DATA.get("index", { type: "json", cacheTtl: 60 }))?.months?.[path]))) return null;
    return kept(ctx, `page/${path}`, () => page(request, env, "", path === "all" ? "" : path));
  }
  const short = path?.length === 2 ? path : "", code = short.toUpperCase();
  if (code === "UK") return Response.redirect(`${url.origin}/gb${ending || ""}${url.search}`, 301);
  if (short && !isCountry(code)) return null;
  if (short && short !== short.toLowerCase()) return Response.redirect(`${url.origin}/${short.toLowerCase()}${ending || ""}${url.search}`, 301);
  if (ending === ".ics") return path === "index" ? null : subscribe(url, env, ctx, code);
  if (path === "calendar") return null;
  if (ending === ".md" || (path !== "index" && /\btext\/markdown\b/.test(request.headers.get("accept") || ""))) return kept(ctx, `md/${code || "all"}`, async () => { const r = plain(await markdown(env, code), "text/markdown"); r.headers.set("vary", "accept"); return r; });
  if (path === "index" || ending) return path === "index" && !ending ? Response.redirect(`${url.origin}/`, 301) : null;
  const home = path ? "" : await homeCountry(request, env);
  if (home) return new Response(null, { status: 302, headers: { location: `${url.origin}/${home}${url.search}`, "cache-control": "private, no-store", vary: "sec-fetch-mode" } });
  return kept(ctx, `page/${code || "all"}`, () => page(request, env, code));
}

async function answer(request, env, ctx) {
  const url = new URL(request.url), { pathname } = url, method = request.method;
  if (method === "GET" || method === "HEAD") {
    if (OTHER.test(url.hostname)) return Response.redirect(`https://${HOST}${pathname}${url.search}`, 301);
    const short = await shortPage(request, url, env, ctx); if (short) return short;
    const shared = /^\/og\/([a-z]{2})\.png$/.exec(pathname)?.[1];
    if (shared && isCountry(shared)) return kept(ctx, `og/${shared}`, async () => await shareImage(env, shared.toUpperCase()) || Response.redirect(`${url.origin}/og.png`, 302));
    if (pathname === "/llms.txt") return plain(llms(), "text/plain");
    if (pathname === "/openapi.json") return plain(JSON.stringify(openapi()), "application/json");
    if (pathname === "/robots.txt") return plain(robots(), "text/plain");
    if (pathname === "/sitemap.xml") return plain(await sitemap(env), "application/xml");
    if (pathname.startsWith("/api/v1/")) return await tooMany(request, env) ? open({ message: "Too many requests. Wait a minute." }, 429) : api(url, env);
    if (pathname === "/api/calendar") return new Response(await env.DATA.get("index", { type: "stream", cacheTtl: 60 }) || '{"months":{},"checked":""}', { headers: { "content-type": "application/json; charset=utf-8", "x-content-type-options": "nosniff", "cache-control": "public, max-age=60" } });
    const month = /^\/api\/calendar\/(.+)$/.exec(pathname)?.[1];
    if (month) return MONTH.test(month) ? months(env, month) : no(404, "No such month.");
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
  if (method === "POST" && pathname === "/api/suggestions") return receive(request, env, "suggest");
  if (method === "POST" && pathname === "/api/corrections") return receive(request, env, "correct");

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
    await step("yesterday's senders", async () => { await e.DB.prepare("DELETE FROM senders WHERE day < ?").bind(iso(Date.now())).run(); });
    await step("first entries", () => firstEntries(e));
    await step("feed", () => readFeed(e));
    await step("have i been pwned", () => readHibp(e));
    await step("notices", () => readNotices(e)); // once
    await step("news", () => readNews(e)); // after the two lists, which know more about each attack
    await step("publish", () => publish(e)); // before the logos, so a slow picture never holds back news
    await step("alert", () => alertOwner(e));
    await step("sent-in logos", () => settleLogos(e));
    await step("logos", () => findLogos(e));
    await step("publish logos", () => publish(e));
  },
};
