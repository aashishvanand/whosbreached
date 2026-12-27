// Pages the server writes: the home page and one page a country for people, search engines and link previews, and the
// plain-text versions for AI agents.
import { COUNTRIES } from "../public/validate.js";
import { NAME, HOST } from "../public/site.js";
import { ABOUT, FILTERS, SURE, countries, countryName, entries, iso, site } from "./read.js";

const SHOWN = 40, DAYS = 90;
const html = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const longDay = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const many = (n) => `${n.toLocaleString("en")} cyber attack${n === 1 ? "" : "s"}`;
export const TEXT = { "x-content-type-options": "nosniff", "access-control-allow-origin": "*", "cache-control": "public, max-age=300", "content-security-policy": "default-src 'none'; sandbox" };
export const CSP = "default-src 'none'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export const isCountry = (code) => COUNTRIES.includes(code.toUpperCase());
async function recent(env, code) {
  const now = Date.now(), list = await entries(env, iso(now - DAYS * 864e5), iso(now + 14 * 36e5));
  return code ? list.filter((i) => i.country === code) : list;
}
const cause = (i) => [i.ai === "confirmed" ? "AI used" : i.ai === "claimed" ? "AI reported" : "", i.group && (i.groupStatus === "confirmed" ? i.group : `claimed by ${i.group}`)].filter(Boolean).join(", ") || "not known yet";

/** Fills the static page with real content. The browser then takes over and draws the calendar. */
export async function page(request, env, code = "") {
  const list = await recent(env, code), place = code && countryName(code), where = place ? ` in ${place}` : "";
  const title = place ? `Cyber attacks in ${place} | ${NAME}` : `${NAME}: cyber attacks, day by day`;
  const latest = [...new Set(list.map((i) => i.org))].slice(0, 3).join(", ");
  const about = list.length ? `${many(list.length)} reported${where} in the last ${DAYS} days, with the cause, how certain it is and the news. Latest: ${latest}.` : `Cyber attacks on companies and public bodies${where}, day by day, with the cause and the news.`;
  const address = `${site}/${code.toLowerCase()}`;
  const item = (i) => `<article class="item"><h3>${html(i.org)}</h3><p class="where">${html(countryName(i.country))} · Reported ${longDay(i.date)}</p><p>Cause: ${html(cause(i))}. ${html(SURE[i.status])}.</p><p>${html(i.summary)}</p><div class="read">${i.sources.map((s) => `<a href="${html(s.url)}" rel="noopener noreferrer nofollow ugc">Read at ${html(s.name)}</a>`).join("")}</div></article>`;
  const tag = (name, value, key = "property") => `<meta ${key}="${name}" content="${html(value)}">`;
  const set = (value, name = "content") => ({ element: (e) => { e.setAttribute(name, value); } });
  const asset = await env.ASSETS.fetch(new Request(new URL("/", request.url), { headers: { accept: "text/html" } }));
  const headers = new Headers(asset.headers);
  for (const h of ["etag", "last-modified"]) headers.delete(h);
  headers.set("content-security-policy", CSP); headers.set("cache-control", "public, max-age=300"); headers.set("vary", "accept");
  headers.set("link", `<${address || site}${code ? "" : "index"}.md>; rel="alternate"; type="text/markdown", <${site}/llms.txt>; rel="describedby"; type="text/plain"`);
  return new HTMLRewriter()
    .on("title", { element: (e) => { e.setInnerContent(title); } })
    .on('meta[name="description"]', set(about)).on('link[rel="canonical"]', set(address, "href"))
    .on("head", { element: (e) => { e.append([tag("og:title", title), tag("og:description", about), tag("og:url", address), tag("og:site_name", NAME), tag("og:type", "website"), tag("twitter:card", "summary", "name"), code && !list.length ? tag("robots", "noindex", "name") : ""].join(""), { html: true }); } })
    .on("body", { element: (e) => { e.setAttribute("data-country", code); if (env.TURNSTILE_SITEKEY && env.TURNSTILE_SECRET) e.setAttribute("data-turnstile", env.TURNSTILE_SITEKEY); } })
    .on("#finding", { element: (e) => { e.setInnerContent(place ? `Cyber attacks in ${place}` : "Who was attacked, day by day"); } })
    .on("#finding-more", { element: (e) => { e.setInnerContent(list.length ? `${many(list.length)} reported in the last ${DAYS} days.` : `Nothing reported${where} in the last ${DAYS} days.`); } })
    .on("#list", { element: (e) => { e.setInnerContent(list.slice(0, SHOWN).map(item).join(""), { html: true }); } })
    .transform(new Response(asset.body, { headers }));
}

export const lost = () => new Response(`<!DOCTYPE html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Not found | ${NAME}</title><link rel="stylesheet" href="/style.css"><main class="wrap lost"><h1>There's no page here</h1><p>For one country, use its two-letter code, such as <a href="/sg">/sg</a> for Singapore.</p><p><a class="button go" href="/">Go to the calendar</a></p></main></html>`,
  { status: 404, headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": CSP, "x-content-type-options": "nosniff", "cache-control": "public, max-age=300" } });

// ---- Plain text for agents ----
// Text from sources goes on one line with Markdown's marks escaped, so it can't pose as a heading, a link or a new section.
const md = (s) => String(s).replace(/\s+/g, " ").replaceAll('"', "'").replace(/([\\`*_[\]<>#|~])/g, "\\$1");
export async function markdown(env, code = "") {
  const list = await recent(env, code), place = code ? ` in ${countryName(code)}` : "";
  const lines = list.slice(0, 100).flatMap((i) => [`## ${md(i.org)}`, "", `- Country: ${countryName(i.country)}`, `- Reported: ${i.date}`, ...(i.started ? [`- ${i.startedKind === "detected" ? "Detected" : "Attacked"}: ${i.started}`] : []),
    `- Certainty: ${SURE[i.status]}`, `- Cause: ${md(cause(i))}`, `- Quoted summary: "${md(i.summary)}"`, ...i.sources.map((s) => `- News: <${s.url}>`), ...(i.record ? [`- Credit: Incident Details ${i.record}, CC BY 4.0, <https://www.incidentdetails.com/en/incident/${i.record.toLowerCase()}>`] : []), ""]);
  return [`# Cyber attacks${place}`, "", `${many(list.length)} reported in the last ${DAYS} days, newest first.${list.length > 100 ? " The newest 100 are listed; the API has the rest." : ""} Source: ${site}/${code.toLowerCase()}`, "", `${ABOUT.note} ${ABOUT.license}`, "", ...lines].join("\n");
}
export const llms = () => `# ${NAME}

> A public calendar of cyber attacks on companies and public bodies: who, which country, when it was reported, whether AI or a named hacking group was behind it, how certain that is, and links to the news.

${ABOUT.note}
${ABOUT.license}

## Look things up

- MCP server (read only, no key): ${site}/mcp with the tools search_attacks and list_countries
- JSON API (read only, no key): [${site}/api/v1/attacks](${site}/api/v1/attacks), described in [OpenAPI](${site}/openapi.json)
- Countries that have entries: [${site}/api/v1/countries](${site}/api/v1/countries)
- Markdown: [the newest attacks](${site}/index.md), and one page a country, such as [Singapore](${site}/sg.md)
- Calendar feed (iCalendar): ${site}/calendar.ics, or one country, such as ${site}/sg.ics

## Filters for /api/v1/attacks

${Object.entries(FILTERS).map(([k, v]) => `- ${k}: ${v}`).join("\n")}

Example: ${site}/api/v1/attacks?country=SG&cause=ai

## How certain is it?

${Object.entries(SURE).map(([k, v]) => `- ${k}: ${v}`).join("\n")}

Say how certain an entry is when you repeat it. Please keep to 60 requests a minute; answers may be up to five minutes old.
`;
export const openapi = () => {
  const ok = (description, schema) => ({ 200: { description, content: { "application/json": { schema } } } }), s = (type, more = {}) => ({ type, ...more }), nul = (type) => ({ type: [type, "null"] });
  return { openapi: "3.1.0", info: { title: NAME, version: "1.0.0", description: `Read-only. ${ABOUT.note} ${ABOUT.license}` }, servers: [{ url: site }], paths: {
    "/api/v1/attacks": { get: { operationId: "searchAttacks", summary: "Search published cyber attacks, newest first", parameters: Object.entries(FILTERS).map(([name, description]) => ({ name, in: "query", description, schema: s(["limit", "offset"].includes(name) ? "integer" : "string") })),
      responses: { ...ok("Matching attacks", { type: "object", properties: { total: s("integer"), offset: s("integer"), next_offset: nul("integer"), from: s("string"), to: s("string"), attacks: { type: "array", items: { $ref: "#/components/schemas/Attack" } }, about: s("object") } }), 400: { description: "A filter isn't right" }, 429: { description: "Too many requests; wait a minute" } } } },
    "/api/v1/countries": { get: { operationId: "listCountries", summary: "Countries that have attacks listed", responses: ok("Countries", { type: "object", properties: { countries: { type: "array", items: { type: "object", properties: { code: s("string"), name: s("string"), attacks: s("integer"), page: s("string") } } } } }) } } },
  components: { schemas: { Attack: { type: "object", properties: { id: s("string"), organisation: s("string"), country: nul("string"), country_name: nul("string"), reported_on: s("string", { format: "date" }), attacked_on: nul("string"), detected_on: nul("string"), certainty: s("string", { enum: Object.keys(SURE) }), ai: s("string", { enum: Object.keys(ABOUT.ai) }), groups: { type: "array", items: s("string") }, group_certainty: nul("string"), summary: s("string"), news: { type: "array", items: s("string", { format: "uri" }) }, page: s("string"), credit: nul("object"), updated_at: s("string") } } } } };
};
export const robots = () => `User-agent: *\nDisallow: /api/review\n\nSitemap: ${site}/sitemap.xml\n`;
export async function sitemap(env) {
  const list = await countries(env);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[site + "/", ...list.map((c) => c.page)].map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>\n`;
}
