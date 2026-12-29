import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { publish } from "../src/entries.js";
import { sitemap, standing } from "../src/pages.js";
import { iso } from "../src/read.js";
import { publish as add } from "../scripts/desk.js";
import { testEnv } from "./help/env.js";

const today = iso(Date.now());
const site = async () => { const env = testEnv(); for (const date of [today, "2016-05-04"]) await add(env, { org: "Org " + date, country: date === today ? "SG" : "FR", date, status: "confirmed", ai: "none", groupStatus: "none", summary: "It said it was attacked.", sources: [{ url: "https://news.example.com/a" }] }); await publish(env); return env; };
globalThis.caches ??= { default: { match: async () => new Response("the page"), put: async () => {} } }; // every page counts as ready, so only the way there is tested
const open = async (env, path, country, mode = "navigate") => { const r = new Request("https://whosbreached.com" + path, { headers: { accept: "text/html" } }); Object.defineProperty(r, "cf", { value: { country } }); const get = r.headers.get.bind(r.headers); r.headers.get = (k) => k === "sec-fetch-mode" ? mode : get(k); const res = await worker.fetch(r, env, { waitUntil() {} }); return [res.status, res.headers.get("location")]; };

test("how certain an attack is reads apart from its cause", () => {
  assert.equal(standing({ status: "confirmed", ai: "none", group: "" }), "Confirmed. Cause: not known yet."); assert.equal(standing({ status: "reported", ai: "claimed", group: "Everest", groupStatus: "claimed" }), "Reported, not confirmed by the organisation. Cause: AI reported, claimed by Everest.");
});
test("the home page takes a person to their own country, when it has something new", async () => {
  const env = await site();
  assert.deepEqual(await open(env, "/?x=1", "SG"), [302, "https://whosbreached.com/sg?x=1"]);
  for (const c of ["FR", "NP", "T1", undefined]) assert.equal((await open(env, "/", c))[0], 200, "nothing recent there: " + c);
  assert.equal((await open(env, "/", "SG", null))[0], 200, "search engines and programs get the whole list");
  for (const p of ["/all", "/fr", "/2016-05"]) assert.equal((await open(env, p, "SG"))[0], 200, p);
});
test("a month has a page only when it has entries", async () => { const env = await site(); for (const p of ["/2016-06", "/2016-13", "/2016-05.md", "/all.ics"]) assert.equal((await open(env, p, "SG"))[0], 404, p); });
test("the sitemap lists the home page, countries with recent entries and every month", async () => {
  const xml = await sitemap(await site()), at = [...xml.matchAll(/<loc>https:\/\/whosbreached\.com\/(.*?)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(at, ["", "sg", today.slice(0, 7), "2016-05"]); assert.equal((xml.match(/<lastmod>/g) || []).length, 2);
});
