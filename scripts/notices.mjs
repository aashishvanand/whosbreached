#!/usr/bin/env node
// Makes data/notices.json: large attacks from the breach registers of US authorities that name a cause. Run by hand:
//   node scripts/notices.mjs <folder> [smallest number of people, 100000 if left out]
// The folder holds what was downloaded: hhs_open.csv and hhs_archive.csv (the CSV buttons on both tabs of the HHS breach
// portal), wa.json (data.wa.gov/resource/sb4j-ca4h.json?$limit=50000), hi.html (Hawaii's page of notices) and
// published.json (every entry on the site, from /api/calendar/<month>), so that what is listed already stays out.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalOrg, text } from "../public/validate.js";
import { alike } from "../src/entries.js";

const [folder, least = "100000"] = process.argv.slice(2), SMALLEST = Number(least);
if (!folder || !(SMALLEST > 0)) { console.error("Usage: node scripts/notices.mjs <folder> [smallest number of people]"); process.exit(1); }
const read = (name) => readFileSync(join(folder, name), "utf8"), number = (s) => Number(String(s ?? "").replace(/\D/g, "")) || 0;
const american = (s) => { const [, m, d, y] = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s || "") || []; return y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : ""; };

function csv(s) {
  const rows = []; let row = [], cell = "", quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c !== '"') cell += c; else if (s[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") { row.push(cell); cell = ""; if (c === "\n") { rows.push(row); row = []; } }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows;
}

/** Every name in "Cherry Street Services, Inc. d/b/a Cherry Health (CSS)". The one people know, after "d/b/a", comes first. */
function namesOf(s) {
  const bare = text(s.replace(/\([^)]*\)?/g, " ").replace(/[“”"]/g, ""), 200), parts = bare.split(/,?\s+(?:d[/.]?b[/.]?a\.?|on behalf of)\s+/i);
  const tidy = (x) => text(x.replace(/,? (and its|owned and operated by|a member of)\b.*$/i, "").replace(/,?\s+(Inc|LLC|L\.L\.C|Ltd|LLP|PLLC|P\.?C|P\.?A|Corp|Co\. Ltd)\.?,?$/i, "").replace(/[\s,/]+$/, ""), 100);
  const inside = [...s.matchAll(/\(([^)]{4,60})\)/g)].map((m) => m[1].replace(/[“”"]/g, "")).filter((x) => !/^(collectively|blackcat)/i.test(x));
  return [...new Set([...parts.reverse(), ...inside, ...bare.split(/\s*\/\s*/)].map(tidy).filter((x) => x.length > 1))];
}

// "IT incident" also covers data that was left open by mistake.
const MISTAKE = /\b(publicly accessible|inadvertent\w*|accidental\w*|misconfigur\w+|human error|programming error)\b/i, BROKEN = /\b(hack\w*|ransomware|malware|phishing|attack\w*|threat actor|unauthori[sz]ed (third|access|actor|individual|person|part)\w*|intru\w+|cyber\w*)\b/i;
const found = [], skipped = {}, skip = (why) => { skipped[why] = (skipped[why] || 0) + 1; };
for (const file of ["hhs_open.csv", "hhs_archive.csv"]) for (const [name, , , people, sent, type, , vendor, about = ""] of csv(read(file)).slice(1)) {
  if (!/Hacking\/IT Incident/.test(type || "")) { skip("HHS: another cause"); continue; }
  if (MISTAKE.test(about) && !BROKEN.test(about)) { skip("HHS: a mistake, not an attack"); continue; }
  found.push({ from: "HHS", name, people: number(people), date: american(sent), vendor: vendor === "Yes" });
}
for (const r of JSON.parse(read("wa.json"))) {
  if (r.databreachcause !== "Cyberattack") { skip("Washington: another cause"); continue; }
  found.push({ from: "WA", name: r.name, people: number(r.washingtoniansaffected), date: (r.datesubmitted || "").slice(0, 10), started: (r.datestart || "").slice(0, 10), ransom: r.cyberattacktype === "Ransomware", link: `https://data.wa.gov/resource/sb4j-ca4h.json?id=${number(r.id)}` });
}
for (const [row] of read("hi.html").matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
  const [date, , name, type, people] = [...row.matchAll(/<td[\s\S]*?<\/td>/gi)].map(([c]) => text(c.replace(/<[^>]*>/g, " ").replaceAll("&amp;", "&"), 300));
  if (!/^Hacker/i.test(type || "")) continue;
  const [, y, m, d] = /^(\d{4})\/(\d\d?)\.(\d\d?)$/.exec(date) || [];
  found.push({ from: "HI", name, people: number(people), date: y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : american(date), link: /href=["'](https:[^"']+\.pdf)["']/i.exec(row)?.[1] });
}

const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
const same = (a, b) => a.some((x) => b.some((y) => normalOrg(x) === normalOrg(y) || alike(x, y)));
/** Notices or entries by the first word of their names and by the whole name ("HealthEquity", "Health Equity"), so that each one is compared with a few others and not with all. */
const shelf = () => { const all = new Map(), first = (x) => normalOrg(x.split(/[\s,/-]+/).find((w) => normalOrg(w)) || x); const keys = (x) => [first(x), normalOrg(x)]; return { put: (names, v) => { for (const w of new Set(names.flatMap(keys))) all.set(w, [...(all.get(w) || []), v]); }, near: (names) => [...new Set(names.flatMap(keys).flatMap((k) => all.get(k) || []))] }; };
const list = [], seen = shelf(), ORDER = ["HHS", "WA", "HI"]; // HHS counts people in the whole country, the states only their own
for (const n of found.filter((n) => n.people >= SMALLEST && n.date && n.name).sort((a, b) => ORDER.indexOf(a.from) - ORDER.indexOf(b.from) || b.people - a.people)) {
  n.names = namesOf(n.name); n.also = [];
  const twin = seen.near(n.names).find((o) => same(o.names, n.names) && days(o.date, n.date) <= (o.from === n.from ? 45 : 120));
  if (!twin) { list.push(n); seen.put(n.names, n); continue; }
  skip("the same attack in two notices");
  const more = n.names.filter((x) => !twin.names.includes(x)); twin.names.push(...more); seen.put(more, twin); // a third notice may use only the other name
  if (twin.from !== n.from) twin.also.push({ from: n.from, link: n.link });
  twin.ransom ||= n.ransom; if (n.date < twin.date) twin.date = n.date;
  if (!twin.started && n.started <= twin.date) twin.started = n.started;
}
// A notice can come many months after the news, so an entry on the same organisation within a year counts as listed.
const published = shelf();
for (const i of JSON.parse(read("published.json"))) if (["US", "ZZ"].includes(i.country)) { i.names = namesOf(i.org); published.put(i.names, i); }
// Looked up by hand: on the site under another name (New Era Enterprises, NYC Health + Hospitals).
const LISTED = ["New Era Life Insurance Companies 2025-02-11", "New York City Health and Hospitals Corporation 2026-03-24"];
const fresh = list.filter((n) => (!LISTED.includes(`${n.names[0]} ${n.date}`) || skip("listed already")) && (!published.near(n.names).some((i) => same(n.names, i.names) && Math.min(...[n.date, n.started].filter(Boolean).flatMap((a) => [i.date, i.started].filter(Boolean).map((b) => days(a, b)))) <= 365) || skip("listed already")));
const ids = new Set(), out = fresh.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.names[0] < b.names[0] ? -1 : 1).map((n) => {
  const record = `${n.from}-${n.date}-${n.names[0].toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40)}`;
  let id = record; for (let k = 2; ids.has(id); k++) id = `${record}-${k}`;
  ids.add(id);
  return { record: id, org: n.names[0], from: n.from, people: n.people, date: n.date, ...(n.started && n.started <= n.date ? { started: n.started } : {}), ...(n.ransom ? { ransom: true } : {}), ...(n.vendor ? { vendor: true } : {}), ...(n.link ? { link: n.link } : {}), ...(n.also.length ? { also: n.also } : {}) };
});
writeFileSync(new URL("../data/notices.json", import.meta.url), "[\n" + out.map((n) => "  " + JSON.stringify(n)).join(",\n") + "\n]\n");
console.log(out.length, "attacks,", out[0]?.date, "to", out.at(-1)?.date, skipped);
