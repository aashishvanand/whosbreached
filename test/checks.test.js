import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { publicUrl, day, text, checkSuggestion, checkIncident, normalOrg } from "../public/validate.js";
import { imageType, copyLogo } from "../src/logo.js";
import { NAME, HOST } from "../public/site.js";

const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const good = { org: "Example Corp", country: "SG", date: "2026-12-01", news: "https://news.example.com/a", logoUrl: "https://www.example.com/logo.png", summary: "Someone got into the example system.", ai: true, group: "" };

test("addresses: only public https on a named host", () => {
  for (const bad of ["javascript:alert(1)", "data:image/png;base64,AA", "http://a.com/x", "ftp://a.com", "//a.com", "https://localhost/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f.1/", "https://[::1]/", "https://169.254.169.254/latest", "https://user:pw@a.com/", "https://a.com:8443/", "https://db.internal/", "https://printer.local/", "https://intranet/", "https://127.0.0.1.nip.io/", "https://localhost./", "", null, 5, "https://" + "a".repeat(700) + ".com"])
    assert.equal(publicUrl(bad), null, String(bad));
  assert.equal(publicUrl("https://A.com/x?utm_source=q&id=3&fbclid=9#frag"), "https://a.com/x?id=3");
});
test("dates must exist and not be in the future", () => {
  assert.equal(day("2026-02-30", "2026-12-27"), null);
  assert.equal(day("2026-12-28", "2026-12-27"), null);
  assert.equal(day("2026-12-27", "2026-12-27"), "2026-12-27");
});
test("text loses control and direction-changing characters", () => assert.equal(text(" a\u202eb\n\u0000 c ", 50), "ab c"));
test("suggestion: good one passes, each missing field is named", () => {
  assert.ok(checkSuggestion(good).value);
  assert.deepEqual(Object.keys(checkSuggestion({}).errors).sort(), ["country", "date", "logoUrl", "news", "org", "summary"]);
  assert.ok(checkSuggestion({ ...good, news: "javascript:alert(1)" }).errors.news);
  assert.equal(checkSuggestion({ ...good, ai: "yes", status: "confirmed" }).value.ai, false);
});
test("an earlier day must not be after the day it was reported", () => {
  assert.equal(checkSuggestion({ ...good, started: "2026-11-30" }).value.started, "2026-11-30");
  assert.ok(checkSuggestion({ ...good, started: "2026-12-02" }).errors.started);
});
test("published entry needs a source and a stated certainty", () => {
  const e = { ...good, ai: "claimed", groupStatus: "none", status: "confirmed", sources: [{ url: "https://news.example.com/a" }] };
  assert.equal(checkIncident(e).value.sources[0].name, "news.example.com");
  assert.ok(checkIncident({ ...e, sources: [] }).errors.sources);
  assert.ok(checkIncident({ ...e, status: "" }).errors.status);
  assert.ok(checkIncident({ ...e, group: "X" }).errors.groupStatus);
});
test("repeat check ignores legal endings and accents", () => assert.equal(normalOrg("Nestlé S.A."), normalOrg("Nestle S.A.")));
test("logo type comes from bytes, and SVG or HTML is refused", () => {
  assert.equal(imageType(png), "image/png");
  assert.equal(imageType(new TextEncoder().encode("<svg onload=alert(1)>")), null);
});
const answer = (body, init) => new Response(body, init);
test("logo copy follows safe redirects and refuses internal ones", async () => {
  const seen = [];
  const got = await copyLogo("https://a.com/l", { fetcher: async (u) => { seen.push(u); return u.endsWith("/l") ? answer(null, { status: 302, headers: { location: "/real.png" } }) : answer(png); } });
  assert.equal(got.type, "image/png"); assert.deepEqual(seen, ["https://a.com/l", "https://a.com/real.png"]);
  for (const location of ["http://169.254.169.254/", "https://127.0.0.1/", "https://localhost/"]) {
    let calls = 0;
    await assert.rejects(copyLogo("https://a.com/l", { fetcher: async () => { calls++; return answer(null, { status: 302, headers: { location } }); } }), /safe public/);
    assert.equal(calls, 1);
  }
  await assert.rejects(copyLogo("https://a.com/l", { fetcher: async () => answer(null, { status: 302, headers: { location: "https://a.com/l" } }) }), /too often/);
});
test("logo copy stops at 200 KB and refuses non-images", async () => {
  await assert.rejects(copyLogo("https://a.com/l", { fetcher: async () => answer(new Uint8Array(300 * 1024)) }), /200 KB/);
  await assert.rejects(copyLogo("https://a.com/l", { fetcher: async () => answer("<svg/>", { headers: { "content-type": "image/png" } }) }), /PNG/);
});
test("every sample entry passes the site's own checks and has a dated article", () => {
  const list = JSON.parse(readFileSync(new URL("../data/incidents.json", import.meta.url)));
  assert.equal(new Set(list.map((i) => i.id)).size, list.length);
  for (const i of list) { const r = checkIncident(i); assert.equal(r.errors, undefined, i.id); assert.ok(!i.started || i.started <= i.date, i.id); assert.equal(r.value.summary, i.summary, i.id + " summary cut"); }
});
test("the page and the site file agree on the name", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.ok(html.includes(`<title>${NAME}`) && html.includes(`/#calendar">${NAME}</a>`) && html.includes(`https://${HOST}/`));
});
