// Logos. One that Wikimedia or Have I Been Pwned hosts is shown from there. One from any other site is copied once, and
// our own copy is served, so a site we don't know never learns who visits this one and can't swap the picture.
import { hostedLogo, normalOrg, publicUrl } from "../public/validate.js";
import { markDirty } from "./entries.js";

const MAX = 200 * 1024, HOPS = 3, TIMEOUT = 6000;

/** The type is read from the bytes, never from what the server says. SVG is refused because it can carry scripts. */
export function imageType(b) {
  const at = (i, ...v) => v.every((x, n) => b[i + n] === x);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "image/gif";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

/**
 * People paste Wikipedia addresses in many forms: the page about the file, the SVG itself, a thumbnail. Wikimedia
 * draws a PNG of any of them, at fixed widths only, so all of these become the 250-pixel PNG. Others pass through.
 */
export function wikimediaPng(address) {
  const url = publicUrl(address); if (!url) return null;
  const { hostname, pathname, hash } = new URL(address.trim());
  const page = /^(?:commons\.wikimedia|[a-z-]+\.(?:m\.)?wikipedia|commons\.m\.wikimedia)\.org$/.test(hostname);
  let file = null;
  if (page) file = /(?:\/wiki\/|\/media\/)(?:[^/:]+):([^/]+\.(?:svg|png|jpe?g|gif|webp))$/i.exec(hash.includes("/media/") ? hash : pathname)?.[1];
  else if (hostname === "upload.wikimedia.org" || hostname === "thumb.wikimedia.org") {
    const m = /^\/wikipedia\/([a-z-]+)\/(?:thumb\/)?([0-9a-f])\/(\2[0-9a-f])\/([^/]+\.(svg|png|jpe?g|gif|webp))(?:\/[^/]+)?$/i.exec(pathname);
    if (!m) return url;
    const [, wiki, a, ab, name, ext] = m;
    return `https://upload.wikimedia.org/wikipedia/${wiki}/thumb/${a}/${ab}/${name}/250px-${name}${/svg/i.test(ext) ? ".png" : ""}`;
  }
  // Special:FilePath finds the file and rounds the width itself.
  return file ? `https://${hostname.replace(".m.", ".")}/wiki/Special:FilePath/${file}?width=250` : url;
}

/** Fetches a picture once. Every redirect is checked like the first address. */
export async function copyLogo(address, { fetcher = fetch, agent = "" } = {}) {
  let url = wikimediaPng(address);
  for (let hop = 0; url && hop <= HOPS; hop++) {
    const res = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(TIMEOUT), headers: { accept: "image/png,image/jpeg,image/webp,image/gif", ...(agent ? { "user-agent": agent } : {}) } });
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      await res.body?.cancel();
      let to = null; try { to = next && new URL(next, url).href; } catch {}
      url = publicUrl(to);
      continue;
    }
    if (!res.ok || !res.body) throw new Error("The logo address didn't answer with an image.");
    const chunks = []; let size = 0;
    for (const reader = res.body.getReader(); ;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX) { await reader.cancel(); throw new Error("The logo is over 200 KB."); }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let o = 0;
    for (const c of chunks) { bytes.set(c, o); o += c.byteLength; }
    const type = imageType(bytes);
    if (!type) throw new Error("The logo isn't a PNG, JPEG, WebP or GIF.");
    return { type, bytes };
  }
  throw new Error(url ? "The logo address redirects too often." : "The logo address isn't a safe public one.");
}

/**
 * Keeps a copy in Cloudflare Images when LOGO_STORE is "images" and the account has Images storage, otherwise in KV.
 * KV always holds the note of where the copy is, so both kinds can live side by side.
 */
export async function keepLogo(env, id, { type, bytes }) {
  if (env.LOGO_STORE === "images" && env.IMAGES?.hosted) {
    try {
      const { id: at } = await env.IMAGES.hosted.upload(new Blob([bytes]).stream(), { filename: `${id}.${type.slice(6)}`, requireSignedURLs: false });
      await env.DATA.put("logo:" + id, "", { metadata: { type, at } });
      return "/logo/" + id;
    } catch (e) { console.warn("Cloudflare Images refused a logo, so it went to KV:", e.message); }
  }
  await env.DATA.put("logo:" + id, bytes, { metadata: { type } });
  return "/logo/" + id;
}
export async function readLogo(env, id) {
  const { value, metadata } = await env.DATA.getWithMetadata("logo:" + id, { type: "stream", cacheTtl: 86400 });
  if (!metadata?.type) return null;
  return { type: metadata.type, body: metadata.at ? await env.IMAGES.hosted.image(metadata.at).bytes() : value };
}
export async function dropLogo(env, id) {
  const { metadata } = await env.DATA.getWithMetadata("logo:" + id);
  if (metadata?.at) await env.IMAGES?.hosted?.image(metadata.at).delete().catch(() => {});
  await env.DATA.delete("logo:" + id);
}

/** What to store for a logo address: the address itself when a trusted site hosts it, otherwise a note to copy it. */
export function placeLogo(address) {
  const url = wikimediaPng(address);
  return !url ? "" : hostedLogo(url) || "copy:" + url;
}
/** Does what the review command left as a note: copies a logo from another site, or deletes the copy of a taken-down entry. */
export async function settleLogos(env, { fetcher = fetch } = {}) {
  const { results } = await env.DB.prepare("SELECT id, date, logo FROM incidents WHERE logo = 'drop' OR logo LIKE 'copy:%' LIMIT 10").all();
  for (const r of results) {
    let logo = "";
    if (r.logo === "drop") await dropLogo(env, r.id);
    else try { logo = await keepLogo(env, r.id, await copyLogo(r.logo.slice(5), { fetcher, agent: env.AGENT })); } catch (e) { console.warn("A logo wasn't copied:", e.message); }
    await env.DB.batch([env.DB.prepare("UPDATE incidents SET logo = ? WHERE id = ? AND logo = ?").bind(logo, r.id, r.logo), ...markDirty(env, r.date)]);
  }
  return results.length;
}

// ---- Logos nobody pasted ----
const quote = (s) => JSON.stringify(s.replace(/[\\"]/g, "")).slice(0, 160);
/** Asks Wikidata for organisations with exactly this name, a logo and a country. */
export const wikidataQuery = (names) => `SELECT ?n ?i ?l ?c WHERE{VALUES ?n{${names.flatMap((n) => [quote(n) + "@en", quote(n) + "@mul"]).join(" ")}}?i rdfs:label|skos:altLabel ?n;wdt:P154 ?l.OPTIONAL{?i wdt:P17/wdt:P297 ?a}OPTIONAL{?i wdt:P159/wdt:P17/wdt:P297 ?b}BIND(COALESCE(?a,?b) AS ?c)}LIMIT 400`;

/** The one logo that fits the name and the country. Two different fits mean no logo: a wrong logo accuses the wrong company. */
export function pickLogos(orgs, bindings) {
  const found = new Map();
  for (const o of orgs) {
    const fits = bindings.filter((b) => normalOrg(b.n?.value || "") === o.org_key && b.c?.value === o.country);
    if (new Set(fits.map((b) => b.i.value)).size !== 1) continue;
    const files = [...new Set(fits.map((b) => decodeURIComponent(b.l.value.split("/").pop()).replaceAll("_", " ")))];
    found.set(o.org_key + "|" + o.country, "File:" + files[0]);
  }
  return found;
}

/** Looks up logos for a few organisations a run. Only files that Wikimedia Commons marks as public domain or CC0 are used. */
export async function findLogos(env, { fetcher = fetch, now = Date.now() } = {}) {
  await env.DB.prepare("INSERT OR IGNORE INTO orgs (org_key, country, org) SELECT org_key, country, max(org) FROM incidents WHERE logo = '' AND gone = '' AND country != 'ZZ' GROUP BY org_key, country").run();
  const { results: orgs } = await env.DB.prepare("SELECT * FROM orgs WHERE logo = '' AND tried < ? ORDER BY tried, rowid DESC LIMIT 40").bind(new Date(now - 60 * 864e5).toISOString()).all();
  let found = 0;
  if (orgs.length) {
    const ask = async (url) => { const r = await fetcher(url, { signal: AbortSignal.timeout(20_000), headers: { accept: "application/json", "user-agent": env.AGENT } }); if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`); return r.json(); };
    const answer = await ask("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(wikidataQuery(orgs.map((o) => o.org))));
    const picks = pickLogos(orgs, answer.results.bindings);
    const free = new Map();
    if (picks.size) {
      const info = await ask("https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=250&iiextmetadatafilter=License&titles=" + encodeURIComponent([...new Set(picks.values())].join("|")));
      for (const p of info.query?.pages || []) {
        const i = p.imageinfo?.[0], host = i && new URL(i.thumburl).hostname;
        if (/^(pd|cc0|public domain)/i.test(i?.extmetadata?.License?.value || "") && /^(upload|thumb)\.wikimedia\.org$/.test(host)) free.set(p.title, i.thumburl);
      }
    }
    for (const o of orgs) {
      const logo = hostedLogo(wikimediaPng(free.get(picks.get(o.org_key + "|" + o.country)) || "")); if (logo) found++;
      await env.DB.prepare("UPDATE orgs SET logo = ?, tried = ? WHERE org_key = ? AND country = ?").bind(logo, new Date(now).toISOString(), o.org_key, o.country).run();
    }
  }
  // Give every entry without a logo the one its organisation has by now.
  const { results: want } = await env.DB.prepare("SELECT i.id, i.date, o.logo FROM incidents i JOIN orgs o USING (org_key, country) WHERE i.logo = '' AND o.logo != '' LIMIT 100").all();
  if (want.length) await env.DB.batch([...want.map((w) => env.DB.prepare("UPDATE incidents SET logo = ? WHERE id = ?").bind(w.logo, w.id)), ...markDirty(env, ...want.map((w) => w.date))]);
  return { looked: orgs.length, found };
}
