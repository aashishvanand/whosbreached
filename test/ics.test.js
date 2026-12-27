import test from "node:test";
import assert from "node:assert/strict";
import { calendar, fold } from "../src/ics.js";

const NOW = Date.parse("2026-12-28T00:00:00Z");
const entry = (n, o = {}) => ({ id: "e" + n, org: "Org " + n, country: "SG", date: "2026-12-20", status: "confirmed", ai: "none", group: "", groupStatus: "none", summary: "What happened; in short, a \\ test.", sources: [{ url: "https://news.example.com/" + n }], logo: "", rev: 0, changed: "2026-12-21T10:00:00.000Z", ...o });
const make = (list, filter = {}) => calendar(list, filter, { now: NOW });
const events = (ics) => ics.split("BEGIN:VEVENT").slice(1);

test("entries last all day, leave people free and have no alert", () => {
  const ics = make([entry(1)]), [e] = events(ics);
  assert.ok(e.includes("DTSTART;VALUE=DATE:20261220\r\n") && e.includes("DTEND;VALUE=DATE:20261221\r\n") && e.includes("TRANSP:TRANSPARENT"));
  assert.ok(!ics.includes("VALARM") && !ics.includes("ATTENDEE")); assert.ok(e.includes("UID:e1@whosbreached.com"));
  assert.ok(e.includes("What happened\\; in short\\, a \\\\ test."));
});
test("never more than three entries a day", () => {
  assert.equal(events(make([1, 2, 3].map((n) => entry(n)))).length, 3);
  const busy = events(make(Array.from({ length: 60 }, (_, n) => entry(n)))); assert.equal(busy.length, 1); assert.ok(busy[0].includes("SUMMARY:60 cyber attacks reported") && busy[0].replaceAll("\r\n ", "").includes("and 20 more"));
});
test("country and cause narrow it", () => {
  const list = [entry(1), entry(2, { country: "US", ai: "claimed" }), entry(3, { country: "US", group: "X", groupStatus: "claimed" })];
  assert.equal(events(make(list, { country: "US" })).length, 2); assert.equal(events(make(list, { cause: "ai" })).length, 1); assert.equal(events(make(list, { country: "SG", cause: "group" })).length, 0);
});
test("a line can't be longer than 75 bytes or smuggle in another one", () => {
  const ics = make([entry(1, { org: "Ünïcødé ".repeat(12) + "\r\nBEGIN:VALARM", summary: "日本語".repeat(80) })]);
  for (const l of ics.split("\r\n")) assert.ok(new TextEncoder().encode(l).length <= 75, l);
  assert.ok(!/^BEGIN:VALARM/m.test(ics)); assert.ok(!/[^\r]\n/.test(ics)); assert.equal(fold("a".repeat(80)).split("\r\n ").join(""), "a".repeat(80));
});
