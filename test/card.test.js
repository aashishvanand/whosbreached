import test from "node:test";
import assert from "node:assert/strict";
import { crc32, inflateSync } from "node:zlib";
import worker from "../src/index.js";
import { card, lines, naming } from "../src/card.js";
import { publish } from "../src/entries.js";
import { countryName, iso } from "../src/read.js";
import { publish as add } from "../scripts/desk.js";
import { COUNTRIES } from "../public/validate.js";
import { testEnv } from "./help/env.js";

/** Takes a PNG apart and checks it as a reader would: every chunk's length and sum, and the number of dots. */
function open(png) {
  const b = Buffer.from(png), parts = {}; assert.equal(b.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  for (let at = 8; at < b.length;) { const n = b.readUInt32BE(at), body = b.subarray(at + 4, at + 8 + n); assert.equal(b.readUInt32BE(at + 8 + n), crc32(body)); parts[body.toString("latin1", 0, 4)] = body.subarray(4); at += 12 + n; }
  const dots = inflateSync(parts.IDAT); assert.deepEqual([parts.IHDR.readUInt32BE(0), parts.IHDR.readUInt32BE(4), dots.length], [1200, 630, 1201 * 630]);
  assert.ok("IEND" in parts); assert.ok(dots.every((d) => d < parts.PLTE.length / 3)); return dots;
}
const inked = (dots, x1, x2, y1, y2) => { for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) if (dots[y * 1201 + 1 + x] === 15) return true; return false; };

test("the picture is a sound PNG, with the words left of the calendar", async () => {
  const dots = open(await card("Singapore", ["40 cyber attacks reported", "in the last 90 days"], ["Example Bank"]));
  assert.ok(inked(dots, 70, 620, 180, 300)); assert.ok(inked(dots, 70, 620, 515, 552)); assert.ok(!inked(dots, 621, 1200, 0, 630)); assert.ok(!inked(dots, 0, 66, 0, 630));
  assert.ok(!inked(open(await card("Singapore", ["1 cyber attack reported"], [])), 70, 620, 515, 552));
});
test("every country's name fits, and names of organisations only whole", () => {
  for (const c of COUNTRIES.filter((c) => c !== "ZZ")) assert.ok(lines("huge", countryName(c), 2) || lines("large", countryName(c), 3), countryName(c));
  assert.deepEqual(naming(["Сбербанк", "Škoda", "A".repeat(90), "B", "C", "D"]), ["Latest confirmed: Škoda, B, C"]); assert.deepEqual(naming(["기꾸미집"]), []);
  assert.deepEqual(naming(["\u0301", "m".repeat(14) + " \u0301", "Two  spaces"]), ["Latest confirmed:", "mmmmmmmmmmmmmm, Two spaces"], "a lone accent is no word");
});
test("a country's page shows its own picture; one with nothing recent shows the site's", async () => {
  // Node has no HTMLRewriter: this one gives back only what the page adds to its head.
  const { caches: kept, HTMLRewriter: rewriter } = globalThis; globalThis.HTMLRewriter = class { on(at, h) { if (at === "head") h.element({ append: (s) => { this.head = s; } }); return this; } transform() { return new Response(this.head); } };
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  try {
    const env = testEnv({ ASSETS: { fetch: async () => new Response("") } }), at = (path) => worker.fetch(new Request("https://whosbreached.com" + path), env, { waitUntil() {} });
    for (const status of ["confirmed", "reported"]) await add(env, { org: status + " Org", country: "SG", date: iso(Date.now()), status, ai: "none", groupStatus: "none", summary: "It said it was attacked.", sources: [{ url: "https://news.example.com/" + status }] });
    await publish(env); const res = await at("/og/sg.png"); assert.deepEqual([res.status, res.headers.get("content-type")], [200, "image/png"]);
    const odd = testEnv(); await add(odd, { org: "m".repeat(14) + " \u0301", country: "SG", date: iso(Date.now()), status: "confirmed", ai: "none", groupStatus: "none", summary: "It said it was attacked.", sources: [{ url: "https://news.example.com/odd" }] });
    await publish(odd); assert.equal((await worker.fetch(new Request("https://whosbreached.com/og/sg.png"), odd, { waitUntil() {} })).status, 200, "an odd name breaks nothing");
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(await card("Singapore", ["2 cyber attacks reported", "in the last 90 days"], ["confirmed Org"])), "it names only what is confirmed");
    const none = await at("/og/fr.png"); assert.deepEqual([none.status, none.headers.get("location")], [302, "https://whosbreached.com/og.png"]);
    const shown = async (path) => /property="og:image" content="([^"]*)"/.exec(await (await at(path)).text())?.[1];
    assert.equal(await shown("/sg"), `https://whosbreached.com/og/sg.png?day=${iso(Date.now())}`); for (const p of ["/fr", "/"]) assert.equal(await shown(p), "https://whosbreached.com/og.png", p);
    for (const p of ["/og/xx.png", "/og/zz.png", "/og/SG.png", "/og/sg.jpg"]) assert.equal((await at(p)).status, 404, p);
  } finally { Object.assign(globalThis, { caches: kept, HTMLRewriter: rewriter }); }
});
