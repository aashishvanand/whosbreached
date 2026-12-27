import test from "node:test";
import assert from "node:assert/strict";
import { wikimediaPng, pickLogos, findLogos, keepLogo, readLogo } from "../src/logo.js";
import { save } from "./help/feed.js";
import { testEnv, record } from "./help/env.js";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const thumb = "https://upload.wikimedia.org/wikipedia/commons/thumb/6/6a/DoorDash_Logo.svg/250px-DoorDash_Logo.svg.png";
test("every way people paste a Wikipedia logo becomes the PNG at a width Wikimedia serves", () => {
  for (const u of ["https://upload.wikimedia.org/wikipedia/commons/6/6a/DoorDash_Logo.svg", thumb, "https://upload.wikimedia.org/wikipedia/commons/thumb/6/6a/DoorDash_Logo.svg/1200px-DoorDash_Logo.svg.png", "https://thumb.wikimedia.org/wikipedia/commons/thumb/6/6a/DoorDash_Logo.svg/500px-DoorDash_Logo.svg.png?utm_source=x"]) assert.equal(wikimediaPng(u), thumb);
  const path = "https://commons.wikimedia.org/wiki/Special:FilePath/DoorDash_Logo.svg?width=250";
  assert.equal(wikimediaPng("https://commons.wikimedia.org/wiki/File:DoorDash_Logo.svg"), path);
  assert.equal(wikimediaPng("https://en.wikipedia.org/wiki/DoorDash#/media/File:DoorDash_Logo.svg"), path.replace("commons.wikimedia", "en.wikipedia"));
  assert.equal(wikimediaPng("https://en.m.wikipedia.org/wiki/File:DoorDash_Logo.svg"), path.replace("commons.wikimedia", "en.wikipedia"));
  assert.equal(wikimediaPng("https://example.com/logo.png"), "https://example.com/logo.png");
  assert.equal(wikimediaPng("https://127.0.0.1/File:x.svg"), null);
  assert.equal(wikimediaPng("https://upload.wikimedia.org.evil.com/wikipedia/commons/6/6a/A.svg"), "https://upload.wikimedia.org.evil.com/wikipedia/commons/6/6a/A.svg");
});
const hit = (n, c, i, l) => ({ n: { value: n }, c: c && { value: c }, i: { value: i }, l: { value: "http://commons.wikimedia.org/wiki/Special:FilePath/" + l } });
test("a logo is taken only when one organisation fits both the name and the country", () => {
  const org = [{ org_key: "acme", country: "SG" }];
  assert.equal(pickLogos(org, [hit("Acme", "SG", "Q1", "Acme%20logo.svg"), hit("Acme", "US", "Q2", "Other.svg")]).get("acme|SG"), "File:Acme logo.svg");
  assert.equal(pickLogos(org, [hit("Acme", "US", "Q2", "Other.svg")]).size, 0);
  assert.equal(pickLogos(org, [hit("Acme", null, "Q2", "Other.svg")]).size, 0);
  assert.equal(pickLogos(org, [hit("Acme", "SG", "Q1", "A.svg"), hit("Acme", "SG", "Q3", "B.svg")]).size, 0);
});
test("found logos are copied, only when they are public domain, and reach the entries", async () => {
  const env = testEnv(); await save(env, [record({ victim: { name: "Free Co", countries: ["SG"] } }), record({ victim: { name: "Paid Co", countries: ["SG"] } })]);
  const fetcher = async (address) => {
    const u = new URL(address);
    if (u.hostname === "query.wikidata.org") return Response.json({ results: { bindings: [hit("Free Co", "SG", "Q1", "Free.svg"), hit("Paid Co", "SG", "Q2", "Paid.svg")] } });
    if (u.hostname === "commons.wikimedia.org") return Response.json({ query: { pages: [["Free", "pd"], ["Paid", "cc-by-sa-4.0"]].map(([n, v]) => ({ title: `File:${n}.svg`, imageinfo: [{ thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/1/12/${n}.svg/250px-${n}.svg.png`, extmetadata: { License: { value: v } } }] })) } });
    return new Response(PNG);
  };
  assert.deepEqual(await findLogos(env, { fetcher }), { looked: 2, copied: 1 });
  const { results } = await env.DB.prepare("SELECT org, logo FROM incidents ORDER BY org").all();
  assert.match(results[0].logo, /^\/logo\/o-[0-9a-f]{20}$/); assert.equal(results[1].logo, "");
  assert.equal((await readLogo(env, results[0].logo.slice(6))).type, "image/png");
  assert.deepEqual(await findLogos(env, { fetcher }), { looked: 0, copied: 0 }, "asks again only after two months");
});
test("Cloudflare Images is used when it works, and KV when the account doesn't have it", async () => {
  const kept = new Map(), IMAGES = { hosted: { upload: async (s) => { kept.set("cf-1", await new Response(s).bytes()); return { id: "cf-1" }; }, image: (id) => ({ bytes: async () => kept.get(id) }) } };
  const a = testEnv({ LOGO_STORE: "images", IMAGES }); await keepLogo(a, "x", { type: "image/png", bytes: PNG });
  assert.deepEqual(await readLogo(a, "x"), { type: "image/png", body: PNG }); assert.equal(a.DATA.kv.get("logo:x").metadata.at, "cf-1");
  const b = testEnv({ LOGO_STORE: "images", IMAGES: { hosted: { upload: async () => { throw new Error("needs a paid plan"); } } } }); await keepLogo(b, "x", { type: "image/png", bytes: PNG });
  assert.deepEqual(await readLogo(b, "x"), { type: "image/png", body: PNG });
});
