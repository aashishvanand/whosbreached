import { COUNTRIES, PROBLEMS, checkCorrection, checkSuggestion, hostedLogo, publicUrl } from "./validate.js";
import { NAME } from "./site.js";
import { LOGOS } from "./logos.js";
import { ICONS, kindOf } from "./icons.js";
import { store } from "./store.js";

const $ = (id) => document.getElementById(id);
const names = new Intl.DisplayNames(["en"], { type: "region" });
const country = (code) => { if (code === "ZZ") return "Country not given"; try { return names.of(code); } catch { return code; } };
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const MONTHS = "January February March April May June July August September October November December".split(" ");
const dayName = (d, year) => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1]}${year ? " " + d.slice(0, 4) : ""}`;
const monthName = (m) => `${MONTHS[+m.slice(5, 7) - 1]} ${m.slice(0, 4)}`;
const pad = (n) => String(n).padStart(2, "0");
const now = new Date();
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const shift = (m, by) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7) - 1 + by, 1)); return d.toISOString().slice(0, 7); };

/** Builds elements. Text always goes in as text, never as markup, so an entry can't inject code. */
function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v; else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  node.append(...kids.flat().filter((x) => x != null && x !== false));
  return node;
}

const PER_PAGE = 40;
let all = [], loaded = false, shownOf = null; // `all` holds one month: the one named in shownOf
let wanted = document.body.dataset.country || null; // the country in the address, until its month has loaded
const dated = (path) => /^\/(\d{4}-\d\d)$/.exec(path)?.[1]; // the month in an address such as /2016-05
let path = location.pathname;
let index = { months: {}, checked: "" }, month = today.slice(0, 7), chosen = null, asked = null, room = PER_PAGE;
const groupsOf = (i) => (i.group || "").split(",").map((g) => g.trim()).filter(Boolean);

function shape(d, look) {
  const make = (name, given) => { const e = document.createElementNS("http://www.w3.org/2000/svg", name); for (const [k, v] of Object.entries(given)) e.setAttribute(k, v); return e; };
  const svg = make("svg", { viewBox: "0 0 24 24" }); svg.append(make("path", { d, ...look })); return svg;
}
const icon = (i) => shape(ICONS[kindOf(i.org, i.sector)], { fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" });
function logo(i) {
  const box = el("span", { class: "logo" + (i.ai && i.ai !== "none" ? " ai" : ""), "aria-hidden": "true" });
  const known = /^si:([a-z0-9]+)$/.exec(i.logo || "")?.[1];
  if (known && LOGOS[known]) {
    box.append(shape(LOGOS[known].path, { fill: "#" + LOGOS[known].hex }));
  } else if (/^\/logo\/[\w-]+$/.test(i.logo || "") || hostedLogo(i.logo)) { // our own copy, or one of the two sites that host logos
    const img = el("img", { src: i.logo, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
    img.addEventListener("error", () => { img.replaceWith(icon(i)); });
    box.append(img);
  } else box.append(icon(i));
  return box;
}
const rank = (i) => (i.ai !== "none" ? 2 : 0) + (i.logo ? 1 : 0); // a phone shows one tile a day, so AI attacks go first

// ---- Calendar ----
function matches(i) {
  const q = $("f-text").value.trim().toLowerCase(), c = $("f-country").value, cause = $("f-cause").value;
  if (q && !`${i.org} ${i.group} ${country(i.country)}`.toLowerCase().includes(q)) return false;
  if (c && i.country !== c) return false;
  if (cause === "ai") return i.ai !== "none";
  if (cause === "group") return !!i.group;
  if (cause === "unknown") return i.ai === "none" && !i.group;
  if (cause.startsWith("g:")) return groupsOf(i).includes(cause.slice(2));
  return true;
}

function fillFilters() {
  const keep = [wanted ?? $("f-country").value, $("f-cause").value];
  const count = (list) => list.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const option = (value, label) => el("option", { value }, label);
  const countries = [...count(all.map((i) => i.country))].sort((a, b) => country(a[0]).localeCompare(country(b[0])));
  $("f-country").replaceChildren(option("", "All countries"), ...countries.map(([c, n]) => option(c, `${country(c)} (${n})`)));
  const groups = [...count(all.flatMap(groupsOf))].sort((a, b) => a[0].localeCompare(b[0]));
  const byGroup = el("optgroup", { label: "One group" }, groups.map(([g, n]) => option("g:" + g, `${g} (${n})`)));
  $("f-cause").replaceChildren(option("", "All causes"), option("ai", "AI used or suspected"), option("group", "Any hacking group"), option("unknown", "Not known yet"), ...(groups.length ? [byGroup] : []));
  [$("f-country").value, $("f-cause").value] = keep;
  // A country with nothing this month stays picked, so its own page can say so.
  if (keep[0] && $("f-country").selectedIndex < 0) { $("f-country").append(option(keep[0], `${country(keep[0])} (0)`)); $("f-country").value = keep[0]; }
  if ($("f-cause").selectedIndex < 0) $("f-cause").value = "";
  if (loaded) wanted = null;
}

/** Every month that has entries, newest first, so nobody has to press "previous" a hundred times. */
function fillMonths() {
  const box = $("f-month"), list = [...new Set([month, ...Object.keys(index.months)])].sort().reverse(), key = list.join();
  if (box.dataset.key !== key) {
    const years = [...new Set(list.map((m) => m.slice(0, 4)))];
    box.replaceChildren(...years.map((y) => el("optgroup", { label: y }, list.filter((m) => m.startsWith(y)).map((m) => el("option", { value: m }, monthName(m))))));
    box.dataset.key = key;
  }
  box.value = month;
}

function draw() {
  if (!loaded) return;
  const inMonth = all.filter(matches);
  const filtered = !!($("f-text").value.trim() || $("f-country").value || $("f-cause").value);
  $("f-clear").hidden = !filtered; $("everywhere").hidden = !$("f-country").value;

  const ai = inMonth.filter((i) => i.ai !== "none").length, places = new Set(inMonth.map((i) => i.country)).size;
  $("finding").textContent = `${inMonth.length.toLocaleString("en")} ${inMonth.length === 1 ? "attack" : "attacks"} reported in ${$("f-country").value && $("f-country").value !== "ZZ" ? country($("f-country").value) + ", " : ""}${monthName(month)}`;
  $("finding-more").textContent = inMonth.length ? `${places > 1 ? `In ${plural(places, "country", "countries")}. ` : ""}${ai ? `${ai === 1 ? "AI was used, or may have been, in 1 of them." : `AI was used, or may have been, in ${ai} of them.`}` : "None is linked to AI so far."}` : filtered ? "Nothing matches your filters this month." : "Nothing on the calendar for this month yet.";

  $("month-name").textContent = monthName(month); fillMonths();
  $("next").disabled = month >= today.slice(0, 7);
  drawLink();
  const byDay = Map.groupBy ? Map.groupBy(inMonth, (i) => i.date) : inMonth.reduce((m, i) => m.set(i.date, [...(m.get(i.date) || []), i]), new Map());
  const busiest = Math.max(8, ...[...byDay.values()].map((l) => l.length)), level = (n) => Math.ceil(4 * n / busiest); // four shades, and a quiet month stays pale
  const first = new Date(month + "-01T00:00:00Z"), blank = (first.getUTCDay() + 6) % 7;
  const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const focus = document.activeElement?.dataset?.day;
  $("grid").replaceChildren(...Array.from({ length: blank }, () => el("span", { class: "day" })), ...Array.from({ length }, (_, n) => {
    const d = `${month}-${pad(n + 1)}`, list = (byDay.get(d) || []).slice().sort((a, b) => rank(b) - rank(a)), mark = d === today ? " today" : "";
    if (!list.length) return el("div", { class: "day" + mark + (d > today ? " ahead" : "") }, el("span", { class: "n" }, String(n + 1)));
    const most = 4, tiles = list.length > most ? most - 1 : list.length;
    return el("button", { type: "button", class: `day l${level(list.length)}${mark}`, "data-day": d, "aria-pressed": String(d === chosen),
      "aria-label": `${dayName(d)}, ${plural(list.length, "attack")}: ${list.slice(0, 5).map((i) => i.org).join(", ")}${list.length > 5 ? ` and ${list.length - 5} more` : ""}`, onclick: () => pickDay(d === chosen ? null : d) },
      el("span", { class: "n" }, String(n + 1)),
      el("span", { class: "tiles" }, list.slice(0, tiles).map(logo),
        list.length > tiles && el("span", { class: "more large" }, `+${list.length - tiles}`),
        list.length > 1 && el("span", { class: "more small" }, `+${list.length - 1}`)));
  }));
  if (focus) document.querySelector(`[data-day="${focus}"]`)?.focus();

  const shown = (chosen ? byDay.get(chosen) || [] : inMonth).slice().sort((a, b) => b.date.localeCompare(a.date) || rank(b) - rank(a) || a.org.localeCompare(b.org));
  $("list-name").textContent = chosen ? dayName(chosen) : `All of ${MONTHS[+month.slice(5) - 1]}`;
  $("whole").hidden = !chosen;
  if (shown.length) {
    const rest = shown.length - room;
    const rows = shown.slice(0, room).flatMap((i, n, list) => [!chosen && i.date !== list[n - 1]?.date && el("h3", { class: "day-name" }, dayName(i.date), el("span", {}, plural(byDay.get(i.date).length, "attack"))), item(i)]).filter(Boolean);
    return $("list").replaceChildren(...rows, rest > 0 ? el("button", { type: "button", class: "more-items", onclick: more }, `Show ${Math.min(rest, PER_PAGE)} more of ${rest}`) : missing());
  }
  const other = filtered ? null : Object.keys(index.months).filter((m) => m !== month).sort().pop();
  $("list").replaceChildren(el("div", { class: "empty" },
    el("p", {}, filtered ? "No attack matches these filters this month." : chosen ? "No attack was reported on this day." : "No attack has been added for this month."),
    other && el("button", { type: "button", onclick: () => turn(other) }, `Go to ${monthName(other)}`), filtered && el("p", {}, "Try another month or clear the filters."), missing()));
}
const missing = () => el("p", { class: "missing" }, "Is one missing? ", el("a", { href: "#suggest" }, "Report a missing attack"));
function more() { const at = room; room += PER_PAGE; draw(); $("list").querySelectorAll(".item")[at]?.querySelector("a")?.focus({ preventScroll: true }); }

/** The subscription follows the country and cause picked in the filters. */
function drawLink() {
  if (!store.calendar) return;
  const c = $("f-country").value, k = ["ai", "group"].includes($("f-cause").value) ? $("f-cause").value : "";
  const url = store.calendar({ country: c, cause: k }), web = url.replace(/^https?:/, "webcal:");
  $("cal-what").textContent = `${k === "ai" ? "Attacks linked to AI" : k === "group" ? "Attacks linked to a hacking group" : "All attacks"}${c ? ` in ${country(c)}` : ""}`;
  $("cal-app").href = web;
  $("cal-google").href = "https://calendar.google.com/calendar/render?cid=" + encodeURIComponent(web);
  $("cal-link").value = url;
}

const when = (i) => i.startedKind === "detected" ? "detected" : /^HIBP-/.test(i.record || "") ? "attacked around" : "attacked"; // that list says its days aren't always exact
const SURE = { confirmed: "Attack confirmed", verified: "Data verified by Have I Been Pwned", reported: "Not confirmed by the organisation", claimed: "Only the attacker says so", denied: "Disputed" };
function causes(i) {
  const tags = [];
  if (i.ai === "confirmed") tags.push(["hot", "AI used"]);
  if (i.ai === "claimed") tags.push(["warm", "AI reported"]);
  if (i.group) tags.push(i.groupStatus === "confirmed" ? ["who", i.group] : ["open", `Claimed by ${i.group}`]);
  return tags;
}
/** Where the entry's facts come from. Both licences ask for this credit. */
function credit(i) {
  const [, from, id] = /^(INC|HIBP)-([\w.-]+)$/.exec(i.record || "") || [], out = (href, label) => el("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);
  if (from === "INC") return el("p", { class: "credit" }, i.auto ? "Shortened from " : "Also in ", out("https://www.incidentdetails.com/en/incident/" + i.record.toLowerCase(), `Incident Details ${i.record}`));
  if (from === "HIBP") return el("p", { class: "credit" }, "From ", out("https://haveibeenpwned.com/Breach/" + id, "Have I Been Pwned"), ", on the day it was listed there.");
  if (/^(HHS|WA|HI)-/.test(i.record || "")) return el("p", { class: "credit" }, "From a public register of breach notices, on the day it was reported there.");
  return i.headline && el("p", { class: "credit" }, "Added automatically from a news headline.");
}
function item(i) {
  return el("article", { class: "item" }, logo(i),
    el("h4", {}, i.org),
    el("p", { class: "where" }, `${country(i.country)}${i.started && i.started !== i.date ? `, ${when(i)} ${dayName(i.started, i.started.slice(0, 4) !== i.date.slice(0, 4))}` : ""}`),
    el("div", { class: "tags" }, el("span", { class: "sure " + i.status }, SURE[i.status]), causes(i).map(([c, t]) => el("span", { class: c }, t))),
    el("p", {}, i.summary),
    el("div", { class: "read" }, (i.sources || []).map((s) => {
      const href = publicUrl(s.url);
      return href && el("a", { href, target: "_blank", rel: "noopener noreferrer nofollow ugc" }, `Read at ${s.name || new URL(href).hostname}`);
    })),
    credit(i),
    store.correct && el("p", { class: "credit" }, el("a", { href: `#fix/${i.date}/${i.id}`, "aria-label": `Report a mistake in the entry on ${i.org}` }, "Report a mistake")));
}
/** Keeps the address in step with the picked country or month, so /sg and /2016-05 can be shared. The home page picks the visitor's own country, so everything is at /all. */
function address() {
  if (!store.paths) return;
  const c = $("f-country").value, one = c && c !== "ZZ", newest = month >= (Object.keys(index.months).sort().pop() || ""), to = one ? "/" + c.toLowerCase() : newest ? "/all" : "/" + month;
  if (location.pathname !== to && !(to === "/all" && location.pathname === "/")) {
    history.pushState(null, "", to); path = to; entitle();
  }
}
/** The tab's title follows the address, the same way as the server writes it. */
function entitle() {
  const c = /^\/([a-z]{2})$/.exec(path)?.[1], m = dated(path);
  document.title = c || m ? `Cyber attacks and data breaches in ${c ? country(c.toUpperCase()) : monthName(m)} | ${NAME}` : `${NAME}: cyber attacks and data breaches, day by day`;
}
function pickDay(d) { chosen = d; room = PER_PAGE; draw(); if (d && matchMedia("(max-width:940px)").matches) { $("list-name").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" }); } }
/** Shows a month, fetching it first. If another month is asked for meanwhile, the late answer is dropped. */
async function go(m, d = null) {
  month = m; chosen = d; room = PER_PAGE;
  $("month-name").textContent = monthName(m); $("grid").setAttribute("aria-busy", "true");
  try {
    const list = await store.month(m);
    if (month !== m) return;
    all = list.filter((i) => i && typeof i.org === "string" && /^\d{4}-\d\d-\d\d$/.test(i.date) && i.date.startsWith(m) && SURE[i.status]);
    shownOf = m; loaded = true; fillFilters(); draw();
  } catch (e) { if (month === m) { if (loaded && shownOf) { month = shownOf; draw(); } problem(e.message); } }
  finally { $("grid").removeAttribute("aria-busy"); }
}
function problem(message) { $("finding").textContent = loaded ? "That month isn't here yet" : "The calendar isn't here yet"; $("finding-more").textContent = message; }

// ---- Suggest ----
const countryOptions = () => [el("option", { value: "" }, "Pick a country"), ...COUNTRIES.map((c) => [c, country(c)]).sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => el("option", { value: c }, n))];
function showErrors(prefix, errors) {
  document.querySelectorAll(`[data-for="${prefix}"]`).forEach((n) => n.remove());
  document.querySelectorAll(".bad").forEach((n) => { n.classList.remove("bad"); n.removeAttribute("aria-invalid"); n.removeAttribute("aria-describedby"); });
  let first;
  for (const [field, message] of Object.entries(errors || {})) {
    const input = $(prefix + field); if (!input) continue;
    input.classList.add("bad"); input.setAttribute("aria-invalid", "true"); input.setAttribute("aria-describedby", prefix + field + "-why");
    input.after(el("span", { class: "why", id: prefix + field + "-why", "data-for": prefix }, message));
    first ||= input;
  }
  first?.focus();
}
async function send(event) {
  event.preventDefault();
  const f = event.target, note = $("s-note"); note.textContent = "";
  if (f.website.value) { note.textContent = "Thank you. A reviewer will read it."; return; }
  const raw = Object.fromEntries(["org", "country", "date", "started", "news", "logoUrl", "summary", "group"].map((k) => [k, f[k].value]));
  const { value, errors } = checkSuggestion({ ...raw, ai: f.ai.checked });
  showErrors("s-", errors);
  if (errors) return;
  if (await deliver(f, "s-", "suggest", value)) { clearDraft(); note.textContent = `Thank you. ${value.org} goes on the calendar once a reviewer has checked the article.`; }
}
/** Sends a checked form. Returns whether it arrived; if it didn't, the form says why and keeps what was typed. */
async function deliver(f, prefix, page, value) {
  const note = $(prefix + "note"), token = f["cf-turnstile-response"]?.value; let arrived = false;
  if (store.turnstile && !token) { note.textContent = "Wait for the box above the button to say you're through, then send it again."; return false; }
  $(prefix + "send").disabled = true;
  try { await store[page === "fix" ? "correct" : page](value, { turnstile: token }); f.reset(); arrived = true; } catch (e) { showErrors(prefix, e.errors); note.textContent = e.message; }
  if (widgets[page]) globalThis.turnstile.reset(widgets[page]); // a token works once
  $(prefix + "send").disabled = false;
  return arrived;
}

// ---- Report a mistake ----
let fixing = null; // the entry that the form is about
/** The address names the entry's day and id, so that a link to this form works on its own. */
async function aim(day, id) {
  const line = $("c-entry"), here = location.hash; fixing = null; $("c-note").textContent = ""; line.textContent = "Loading the entry"; $("c-send").disabled = true;
  try { const i = (await store.month(day.slice(0, 7))).find((x) => x.id === id); if (location.hash !== here) return; fixing = i || null; } catch (e) { if (location.hash === here) line.textContent = e.message; return; }
  line.replaceChildren(...(fixing ? [el("b", {}, fixing.org), `, ${country(fixing.country)}, reported ${dayName(fixing.date, true)}. ${fixing.summary}`] : ["That entry isn't on the calendar any more. ", el("a", { href: "/all" }, "Go to the calendar")]));
  $("c-send").disabled = !fixing;
}
async function sendFix(event) {
  event.preventDefault();
  const f = event.target, note = $("c-note"); note.textContent = "";
  if (f.website.value) { note.textContent = "Thank you. A reviewer will read it."; return; }
  const { value, errors } = checkCorrection({ entry: fixing?.id, ...Object.fromEntries(["problem", "about", "proof", "email"].map((k) => [k, f[k].value])), ours: f.ours.checked });
  showErrors("c-", errors);
  if (!errors && await deliver(f, "c-", "fix", value)) note.textContent = `Thank you. A reviewer will read it and check the entry on ${fixing.org}.`;
}
const DRAFT = "suggest-draft";
const fields = () => [...$("suggest").elements].filter((x) => x.id && x.name && x.name !== "website");
const snapshot = () => Object.fromEntries(fields().map((x) => [x.id, x.type === "checkbox" ? x.checked : x.value]));
const restore = (d) => { for (const x of fields()) if (d && x.id in d) { if (x.type === "checkbox") x.checked = d[x.id]; else x.value = d[x.id]; } };
const saveDraft = () => { try { sessionStorage.setItem(DRAFT, JSON.stringify(snapshot())); } catch {} };
const clearDraft = () => { try { sessionStorage.removeItem(DRAFT); } catch {} };

const ago = (iso) => { const h = (Date.now() - Date.parse(iso)) / 36e5; return h < 1 ? "in the last hour" : h < 48 ? `${plural(Math.round(h), "hour")} ago` : `${Math.round(h / 24)} days ago`; };

// ---- Pages ----
function route() {
  const at = location.hash.slice(1), wrong = store.correct && /^fix\/(\d{4}-\d\d-\d\d)\/([\w-]{1,80})$/.exec(at), page = at === "suggest" ? at : wrong ? "fix" : "calendar";
  if (/^\d{4}-\d\d-\d\d$/.test(at) && loaded && chosen !== at) go(at.slice(0, 7), at); // calendar entries link to their day
  for (const p of ["calendar", "suggest", "fix"]) $(p + "-page").hidden = p !== page;
  document.querySelectorAll("nav a").forEach((a) => a.getAttribute("href") === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  if (asked !== null && asked !== page) scrollTo(0, 0);
  asked = page;
  if (page !== "calendar") check(page);
  if (wrong) aim(wrong[1], wrong[2]);
}

/** Cloudflare Turnstile, loaded only when someone opens a form and only when the site has its keys. Each form has its own box. */
const widgets = {};
function check(page) {
  if (!store.turnstile || page in widgets) return;
  const draw = () => { for (const p of Object.keys(widgets)) widgets[p] ||= globalThis.turnstile.render(p === "fix" ? "#fix-turnstile" : "#turnstile", { sitekey: store.turnstile, action: p, size: "flexible" }); };
  const loading = Object.keys(widgets).length > 0; widgets[page] = "";
  if (globalThis.turnstile) return draw();
  if (loading) return; // the script is on its way and draws both
  const s = el("script", { src: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", async: true });
  s.addEventListener("load", draw);
  s.addEventListener("error", () => { for (const p of Object.keys(widgets)) { delete widgets[p]; $(p === "fix" ? "c-note" : "s-note").textContent = "The check for real visitors didn't load. If you block scripts, allow challenges.cloudflare.com and reload."; } });
  document.head.append(s);
}

$("s-country").replaceChildren(...countryOptions());
$("c-problem").replaceChildren(el("option", { value: "" }, "Pick one"), ...Object.entries(PROBLEMS).map(([k, label]) => el("option", { value: k }, label)));
$("fix").addEventListener("submit", sendFix);
$("s-date").max = $("s-started").max = today;
$("subscribe").hidden = !store.calendar;
$("foot-note").textContent = store.note; $("foot-note").hidden = !store.note;
fillFilters();
for (const id of ["f-text", "f-country", "f-cause"]) $(id).addEventListener("input", () => { chosen = null; room = PER_PAGE; draw(); if (id === "f-country") address(); });
$("f-clear").addEventListener("click", () => { for (const id of ["f-text", "f-country", "f-cause"]) $(id).value = ""; chosen = null; draw(); address(); $("f-text").focus(); });
const turn = (m) => { go(m); address(); };
$("f-month").addEventListener("change", (e) => turn(e.target.value));
$("prev").addEventListener("click", () => turn(shift(month, -1)));
$("next").addEventListener("click", () => turn(shift(month, 1)));
$("whole").addEventListener("click", () => pickDay(null));
$("suggest").addEventListener("submit", send);
$("suggest").addEventListener("input", () => { saveDraft(); globalThis.claude?.hot?.snapshot?.(() => ({ draft: snapshot() })); });
addEventListener("hashchange", route);
addEventListener("popstate", () => { // back and forward
  const c = /^\/([a-z]{2})$/.exec(location.pathname)?.[1]?.toUpperCase() || "";
  if (!store.paths || !loaded || location.pathname === path) return; // only the part after # changed
  path = location.pathname; wanted = c; entitle();
  const m = dated(path) || (c ? month : Object.keys(index.months).sort().pop());
  if (m && m !== month) go(m); else { fillFilters(); chosen = null; room = PER_PAGE; draw(); }
});
try { restore(JSON.parse(sessionStorage.getItem(DRAFT))); } catch {}
globalThis.claude?.hot?.ready?.((d) => d?.draft && restore(d.draft));
route();
$("cal-copy").addEventListener("click", async () => {
  const box = $("cal-link"), note = $("cal-note");
  try { await navigator.clipboard.writeText(box.value); note.textContent = "Link copied."; } catch { box.select(); note.textContent = "Press and hold the link to copy it."; }
});
store.start({
  index(i) {
    const first = !loaded; index = i;
    const days = i.checked ? (Date.now() - Date.parse(i.checked)) / 864e5 : 0;
    $("fresh-note").textContent = !i.checked ? "" : days > 1.5 ? `New attacks haven't come in for ${Math.round(days)} days, so the calendar may be behind.` : `New attacks are added automatically. Last checked ${ago(i.checked)}.`;
    if (!first) return go(month, chosen);
    const at = /^#(\d{4}-\d\d)-\d\d$/.exec(location.hash);
    if (at) return go(at[1], location.hash.slice(1));
    const start = document.body.dataset.month; if (start) return go(start); // a month's page, or the newest month that a country has something in
    return go(i.months[month] ? month : Object.keys(i.months).sort().pop() || month);
  },
  problem,
});
