#!/usr/bin/env node
// Reviewing on your own computer: npm run review. It uses your Cloudflare login (npx wrangler login), so the public site
// has no review page, no key to steal and no address that can change an entry.
import { createInterface } from "node:readline";
import { execFile } from "node:child_process";
import { parseArgs } from "node:util";
import { COUNTRIES, LEVELS, PROBLEMS, checkIncident, latestDay, publicUrl, text } from "../public/validate.js";
import { HOST } from "../public/site.js";
import { countryName } from "../src/read.js";
import { database } from "./d1.js";
import * as desk from "./desk.js";

const HELP = `Who's Breached: review

  npm run review                          go through what waits: publish, correct, reject or skip
  npm run review add                      add an attack by hand
  npm run review correct <name or id>     correct an entry; no source changes it back
  npm run review take-down <name or id>   take an entry off the site for good
  npm run review outlets                  list the trusted news outlets
  npm run review outlets add|pause|resume|remove [name]

Put -- before options:
  --local    use the test database of npm run dev, not the live site
  --org, --country, --date, --started, --status, --ai, --group, --group-status, --summary, --link, --logo
             fill in "add" without being asked; --link can be given up to five times
  --yes      don't ask "Is this right?" at the end of "add"
`;
let args;
try {
  const s = { type: "string" };
  args = parseArgs({ allowPositionals: true, options: { local: { type: "boolean" }, yes: { type: "boolean" }, help: { type: "boolean" }, org: s, country: s, date: s, started: s, status: s, ai: s, group: s, "group-status": s, summary: s, link: { type: "string", multiple: true }, logo: s } });
} catch (e) { console.error(e.message + "\n\n" + HELP); process.exit(1); }
const { values: given, positionals: [what = "", ...rest] } = args;

const env = { DB: database({ local: given.local }) };
const io = createInterface({ input: process.stdin, output: process.stdout });
const paint = (n) => (s) => process.stdout.isTTY && !process.env.NO_COLOR ? `\u001b[${n}m${s}\u001b[0m` : String(s);
const bold = paint(1), dim = paint(2), warn = paint(33), say = console.log;
const clean = (s, max = 600) => text(String(s ?? ""), max); // text from strangers can't move the cursor or change colours
const countries = COUNTRIES.map((c) => [c, countryName(c)]);

class Stop extends Error {}
// Lines are kept until a question wants them, so typed-ahead and piped answers both work, and work in hand is finished
// when the input ends. Only a question that nobody can answer any more stops the command.
const lines = []; let waiting = null, ended = false;
io.on("line", (l) => { if (waiting) { const w = waiting; waiting = null; w.resolve(l); } else lines.push(l); });
io.on("close", () => { ended = true; waiting?.reject(new Stop()); });
function read(prompt) {
  if (lines.length) { say(prompt); return Promise.resolve(lines.shift()); }
  if (ended) return Promise.reject(new Stop());
  io.setPrompt(prompt); io.prompt();
  return new Promise((resolve, reject) => { waiting = { resolve, reject }; });
}

/** Asks until the answer passes. Enter keeps `was`; `check` gives back the value or throws the reason it can't be. */
async function ask(label, was, check = (v) => v) {
  for (;;) {
    const answer = (await read(`${label}${was ? dim(` [${was}]`) : ""}: `)).trim();
    if (answer === "q!") throw new Stop();
    try { return check(answer || was || ""); } catch (e) { say(warn("  " + e.message)); }
  }
}
const choose = (label, list, was) => ask(`${label} (${list.map(([k, t]) => `${k}${t ? " = " + t : ""}`).join(", ")})`, was, (v) => {
  const hit = list.filter(([k]) => v && k.startsWith(v.toLowerCase())); if (hit.length !== 1) throw new Error("Type one of: " + list.map(([k]) => k).join(", ")); return hit[0][0];
});
const yes = async (question) => /^y(es)?$/i.test((await read(question + " (y/n) ")).trim());
function toCountry(v) {
  const s = v.trim().toLowerCase(); if (s === "zz") return "ZZ"; if (s === "uk") return "GB";
  const exact = countries.find(([c, n]) => c.toLowerCase() === s || n.toLowerCase() === s); if (exact) return exact[0];
  const some = s ? countries.filter(([, n]) => n.toLowerCase().startsWith(s)) : [];
  if (some.length === 1) return some[0][0];
  throw new Error(some.length ? "Which one? " + some.slice(0, 6).map(([c, n]) => `${n} (${c})`).join(", ") : "Type a country or its two letters, or ZZ if the article names none.");
}
const STATUS = [["confirmed", "the organisation or an authority says so"], ["reported", "credible news says so"], ["denied", "disputed"], ["claimed", "only the attacker says so"]];
const AI = [["none", "not mentioned"], ["claimed", "reported or suspected"], ["confirmed", "the organisation or an authority says so"]];
const GROUP = [["claimed", "the group claims it"], ["confirmed", "named by the organisation, police or a security firm"]];
/** One field, by the site's own rules: the entry is checked with a stand-in for every other field. */
const field = (name) => (v) => {
  const sample = { org: "Example", country: "SG", date: latestDay(), status: "reported", ai: "none", group: "", groupStatus: "none", summary: "An example summary.", sources: [{ url: "https://example.com/" }], [name]: v };
  const { value, errors } = checkIncident(sample); if (errors?.[name]) throw new Error(errors[name]); return value ? value[name] : v;
};
const link = (v) => { const u = publicUrl(v); if (!u) throw new Error("Paste a full public address, starting with https://"); return u; };

/** Every field, with what is known filled in. Fields given as options aren't asked. */
async function form(s, fixed = {}) {
  const take = (name, make) => name in fixed ? fixed[name] : make();
  const v = {};
  v.org = await take("org", () => ask("Company or public body", s.org, field("org")));
  v.country = await take("country", () => ask("Country", s.country, toCountry));
  v.date = await take("date", () => ask("Day the news reported it, YYYY-MM-DD", s.date, field("date")));
  v.started = await take("started", () => ask("Day of the attack if known, or - for none", s.started || "-", (d) => { if (d === "-") return ""; field("date")(d); if (d > v.date) throw new Error("That is after the day it was reported."); return d; }));
  v.startedKind = !v.started ? "" : s.startedKind || "attack";
  v.status = await take("status", () => choose("How sure is it?", s.status === "verified" ? [["verified", "Have I Been Pwned checked the data"], ...STATUS] : STATUS, s.status)); // no suggestion for a report: read the article first
  v.ai = await take("ai", () => choose("AI in the attack", AI, s.ai));
  v.group = await take("group", () => ask("Hacking group, or - for none", s.group || "-", (g) => g === "-" ? "" : clean(g, 60)));
  v.groupStatus = !v.group ? "none" : await take("groupStatus", () => choose("How is the group known?", GROUP, s.groupStatus && s.groupStatus !== "none" ? s.groupStatus : "claimed"));
  v.summary = await take("summary", () => ask("What happened, in a sentence or two", s.summary, field("summary")));
  v.sources = await take("sources", async () => {
    const list = [{ url: await ask("News article", s.sources?.[0]?.url, link), name: s.sources?.[0]?.name || "" }];
    while (list.length < 5) { const more = await ask("Another article, or Enter to go on", "", (x) => x && link(x)); if (!more) break; list.push({ url: more }); }
    return list;
  });
  return v;
}
async function logoOf(address) {
  if (!address) return "";
  const { logo, problem } = await desk.checkLogo(address, { agent: `WhosBreached/1.0 (+https://${HOST})` });
  if (problem) say(warn(`No logo: ${problem} The site looks for one itself, and shows initials until then.`));
  return logo;
}
function show(v) {
  say(`\n${bold(v.org)}, ${countryName(v.country)}\nReported ${v.date}${v.started ? `, attacked ${v.started}` : ""}. ${v.status}. AI: ${v.ai}. Group: ${v.group ? `${v.group} (${v.groupStatus})` : "none"}\n${v.summary}`);
  for (const s of v.sources) say(dim("  " + s.url));
}
async function repeats(v) {
  const list = await desk.repeats(env, v);
  for (const r of list) say(warn(`Possible repeat: ${clean(r.org)}, ${r.date}${r.gone === "person" ? ", which you took down" : r.gone ? ", which its source withdrew" : ""}`));
  return list.length;
}
const soon = given.local ? "In the test database. Run the update to see it." : `Saved. It shows on ${HOST} after the next update, within 15 minutes or so.`;

async function add() {
  const fixed = {}, set = (name, value, check) => { if (value !== undefined) try { fixed[name] = check(value); } catch (e) { throw new Error(`--${name}: ${e.message}`); } };
  const pick = (list) => (v) => { if (!list.includes(v)) throw new Error("Use one of: " + list.join(", ")); return v; };
  set("org", given.org, field("org")); set("country", given.country, toCountry); set("date", given.date, field("date"));
  set("started", given.started, (d) => d && field("date")(d)); set("status", given.status, pick(STATUS.map(([k]) => k))); set("ai", given.ai, pick(LEVELS));
  set("group", given.group, (g) => clean(g, 60)); set("groupStatus", given["group-status"], pick(LEVELS)); set("summary", given.summary, field("summary"));
  set("sources", given.link, (l) => l.map((url) => ({ url: link(url) })));
  if (["org", "country", "date", "status", "summary", "sources"].every((k) => k in fixed)) for (const [k, v] of [["started", ""], ["ai", "none"], ["group", ""], ["groupStatus", "claimed"]]) if (!(k in fixed)) fixed[k] = v; // enough to go on without questions
  const v = await form({ country: "", ai: "none" }, fixed);
  const logo = await logoOf(given.logo ?? (given.yes ? "" : await ask("Logo address, or Enter to let the site look for one", "")));
  show(v);
  const twice = await repeats(v);
  if (given.yes && twice) throw new Error("Not added, because it may be on the site already. Run it without --yes to decide.");
  if (!given.yes && !await yes(bold("Is this right? Add it?"))) return say("Nothing was added.");
  const { errors } = await desk.publish(env, v, { logo });
  if (errors) throw new Error(Object.values(errors).join(" "));
  say(soon);
}

const openPage = (url) => execFile(process.platform === "darwin" ? "open" : "xdg-open", [url], () => {});
/** Asks for the new version of an entry and saves it. Returns whether it was saved. */
async function rewrite(entry, from = null, extra = "") {
  say(dim("Press Enter to keep what is in brackets. Links stay unless you drop them here."));
  let links = [...entry.sources, ...(extra && !entry.sources.some((s) => s.url === extra) ? [{ url: extra }] : [])];
  for (;;) {
    links.forEach((s, n) => say(dim(`  ${n + 1}. ${s.url}`)));
    const n = await ask("Drop a link by its number, or Enter to go on", "", (v) => { if (v && !links[+v - 1]) throw new Error("Type a number from the list."); return +v; });
    if (!n) break; links = links.filter((_, k) => k !== n - 1);
  }
  while (links.length < 5) { const more = await ask("Another article, or Enter to go on", "", (x) => x && link(x)); if (!more) break; links.push({ url: more }); }
  const v = await form(entry, { sources: links.slice(0, 5) });
  show(v);
  if (!await yes(bold("Save this in place of the entry?"))) return false;
  const { errors } = await desk.correct(env, entry, v, { from });
  if (errors) { say(warn(Object.values(errors).join(" "))); return false; }
  say(soon); return true;
}
/** A reader says that an entry is wrong. */
async function dispute(s) {
  let entry = await desk.entry(env, s.entry);
  say(`${bold(clean(s.org))}: a reader says the entry of ${clean(s.date, 10)} is wrong.`);
  say(`${PROBLEMS[s.problem] || "Something else"}. "${clean(s.about, 1000)}"`);
  say(`${s.ours ? "They say they work for this organisation. Nobody has checked that." : "They don't say that they work there."}${s.email ? ` Answer to: ${clean(s.email, 200)}` : " They left no address."}`);
  const proof = publicUrl(s.proof); if (proof) say(dim(proof));
  for (let seen = null; ; entry = await desk.entry(env, s.entry)) { // read again each time: a source may have changed it meanwhile
    if (!entry) { say(warn("That entry is no longer on the site.")); if (await yes("Delete this report?")) await desk.reject(env, s.id); return; }
    if (seen !== entry.rev) show(entry); seen = entry.rev;
    const act = await choose("What now?", [...(proof ? [["open", "their page"]] : []), ["correct", "the entry"], ["take-down", "the entry, for good"], ["dismiss", "the report"], ["skip"], ["quit"]], proof ? "open" : "skip");
    if (act === "quit" || act === "skip") return act;
    if (act === "open") openPage(proof);
    if (act === "dismiss" && await yes("Leave the entry as it is and delete this report?")) { await desk.reject(env, s.id); say("Dismissed."); return; }
    if (act === "take-down" && await yes(`Take ${clean(entry.org)}, ${entry.date}, down for good? No source can bring it back.`)) { await desk.takeDown(env, entry); await desk.reject(env, s.id); say(soon); return; }
    if (act === "correct" && await rewrite(entry, s.id, proof)) return;
  }
}

async function queue() {
  const { feeds, broken, waiting } = await desk.overview(env);
  const names = { "incident-details": "Incident Details", hibp: "Have I Been Pwned", alerts: "The alert email" };
  for (const f of feeds) if (f.error) say(warn(f.name === "alerts" ? `The alert emails aren't going out: ${clean(f.error)}` : `${names[f.name] || f.name} isn't coming in: ${clean(f.error)} Last good check: ${f.ok_at || "never"}`));
  if (broken.length) say(dim(`${broken.length} outlet${broken.length === 1 ? " isn't" : "s aren't"} working. See: npm run review outlets`));
  if (!waiting.length) return say("Nothing is waiting.");
  say(`${waiting.length} waiting. None of it is public. Press Ctrl+C to stop at any time, or type q! at a question.`);
  for (const [n, s] of waiting.entries()) {
    if (s.id.startsWith("c-")) { say(`\n${dim(`${n + 1} of ${waiting.length}`)}`); if (await dispute(s) === "quit") return; continue; }
    const news = publicUrl(s.news);
    say(`\n${dim(`${n + 1} of ${waiting.length}`)}  ${bold(clean(s.org))}, ${countryName(COUNTRIES.includes(s.country) ? s.country : "ZZ")}, ${clean(s.date, 10)}`);
    say(s.from ? `${clean(s.from)}'s headline: "${clean(s.headline)}"` : `A reader wrote: "${clean(s.summary)}"${s.group ? ` Group: ${clean(s.group)}.` : ""}${s.ai ? " Says AI was used." : ""}`);
    say(dim(news || "The article's address isn't safe to open."));
    await repeats(s);
    for (let next = false; !next;) {
      const act = await choose("What now?", [["open", "the article"], ["publish"], ["reject"], ["skip"], ["quit"]], "open");
      if (act === "quit") return;
      if (act === "skip") next = true;
      if (act === "open") { if (news) openPage(news); }
      if (act === "reject" && await yes(`Reject ${clean(s.org)} for good?`)) { await desk.reject(env, s.id); say("Rejected."); next = true; }
      if (act === "publish") {
        if (!news) { say(warn("It has no safe article address. Reject it, or add the attack with your own link.")); continue; }
        if (!await yes("Did you read the article, and does it support this?")) continue;
        say(dim("Press Enter to keep what is in brackets."));
        const v = await form({ ...s, ai: s.ai ? "claimed" : "none", status: "", sources: [{ url: news, name: s.from || "" }] });
        show(v);
        if (!await yes(bold("Publish this?"))) continue;
        const { errors } = await desk.publish(env, v, { from: s.id, logo: await logoOf(s.logoUrl) });
        if (errors) { say(warn(Object.values(errors).join(" "))); continue; }
        say(soon); next = true;
      }
    }
  }
}

/** One item from a list, by its name or number. */
async function pick(list, label, line) {
  if (list.length === 1) return list[0];
  list.forEach((x, n) => say(`${n + 1}. ${line(x)}`));
  return ask(label, "", (v) => { const x = list[+v - 1]; if (!x) throw new Error("Type a number from the list."); return x; });
}
async function takeDown(q) {
  const list = await desk.find(env, q || await ask("Name or id of the entry", ""));
  if (!list.length) return say("Nothing on the site has that name.");
  const line = (r) => `${clean(r.org)}, ${countryName(r.country)}, ${r.date}`, row = await pick(list, "Which one?", line);
  if (!await yes(`Take ${line(row)} down for good? No source can bring it back.`)) return say("Nothing changed.");
  await desk.takeDown(env, row); say(soon);
}
async function correct(q) {
  const list = await desk.find(env, q || await ask("Name or id of the entry", ""));
  if (!list.length) return say("Nothing on the site has that name.");
  const row = await pick(list, "Which one?", (r) => `${clean(r.org)}, ${countryName(r.country)}, ${r.date}`), entry = await desk.entry(env, row.id);
  show(entry); if (!await rewrite(entry)) say("Nothing changed.");
}
async function outlets([act = "list", ...name]) {
  if (act === "add") {
    const v = { name: await ask("Name", name.join(" ")), hosts: await ask("Web address, such as bbc.com", ""), feed: await ask("News feed (RSS), or Enter if it has none", "") };
    const { value, errors } = await desk.addOutlet(env, v);
    return say(errors ? warn(Object.values(errors).join(" ")) : `${value.name} is on the list. Its headlines come in with the next update.`);
  }
  const list = await desk.outlets(env);
  if (act === "list") {
    for (const o of list) say(`${o.active ? o.error ? warn("broken") : "on    " : dim("paused")}  ${clean(o.name)}${o.error ? warn("  " + clean(o.error)) : o.seen ? dim("  newest headline " + o.seen.slice(0, 10)) : ""}`);
    return say(`${list.length} outlets.`);
  }
  if (!["pause", "resume", "remove"].includes(act)) return say(HELP);
  const q = (name.join(" ") || await ask("Which outlet?", "")).toLowerCase(), hits = list.filter((o) => o.name.toLowerCase() === q), some = hits.length ? hits : list.filter((o) => o.name.toLowerCase().includes(q));
  if (!some.length) return say("No outlet has that name.");
  const o = await pick(some, "Which one?", (x) => clean(x.name));
  if (act === "remove") { if (!await yes(`Remove ${clean(o.name)}?`)) return say("Nothing changed."); await desk.removeOutlet(env, o.id); } else await desk.switchOutlet(env, o.id, act === "resume");
  say(`${clean(o.name)}: ${act === "pause" ? "paused" : act === "resume" ? "on again" : "removed"}.`);
}

try {
  if (given.help || !["", "add", "correct", "take-down", "outlets"].includes(what)) say(HELP);
  else if (what === "add") await add();
  else if (what === "correct") await correct(rest.join(" "));
  else if (what === "take-down") await takeDown(rest.join(" "));
  else if (what === "outlets") await outlets(rest);
  else await queue();
} catch (e) {
  if (e instanceof Stop) say("\nStopped. What you already decided is saved.");
  else { console.error(warn(e.message)); if (/auth|login|token|10000/i.test(e.message)) console.error("Sign in first: npx wrangler login"); process.exitCode = 1; }
}
io.close();
