import { COUNTRIES, KINDS, checkSuggestion, checkIncident, publicUrl } from "./validate.js";
import { NAME } from "./site.js";
import { LOGOS } from "./logos.js";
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
let all = [], queue = [], loaded = false, reviewer = false, shownOf = null; // `all` holds one month: the one named in shownOf
let wanted = document.body.dataset.country || null; // the country in the address, until its month has loaded
let index = { months: {}, checked: "" }, month = today.slice(0, 7), chosen = null, asked = null, room = PER_PAGE;
const groupsOf = (i) => (i.group || "").split(",").map((g) => g.trim()).filter(Boolean);

function logo(i) {
  const box = el("span", { class: "logo" + (i.ai && i.ai !== "none" ? " ai" : ""), "aria-hidden": "true" });
  const known = /^si:([a-z0-9]+)$/.exec(i.logo || "")?.[1];
  if (known && LOGOS[known]) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", LOGOS[known].path); path.setAttribute("fill", "#" + LOGOS[known].hex);
    svg.append(path); box.append(svg);
  } else if (/^\/logo\/[\w-]+$/.test(i.logo || "")) {
    const img = el("img", { src: i.logo, alt: "", loading: "lazy" });
    img.addEventListener("error", () => { img.remove(); box.textContent = letters(i.org); });
    box.append(img);
  } else box.textContent = letters(i.org);
  return box;
}
const rank = (i) => (i.ai !== "none" ? 2 : 0) + (i.logo ? 1 : 0); // a phone shows one tile a day, so AI attacks go first
const letters = (org) => { const w = org.replace(/^(the|city of|bank of) /i, "").split(/\s+/); return (w.length > 1 ? w[0][0] + w[1][0] : w[0].slice(0, 2)).toUpperCase(); };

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

function draw() {
  if (!loaded) return;
  const inMonth = all.filter(matches);
  const filtered = !!($("f-text").value.trim() || $("f-country").value || $("f-cause").value);
  $("f-clear").hidden = !filtered;

  const ai = inMonth.filter((i) => i.ai !== "none").length, places = new Set(inMonth.map((i) => i.country)).size;
  $("finding").textContent = `${inMonth.length.toLocaleString("en")} ${inMonth.length === 1 ? "attack" : "attacks"} reported in ${$("f-country").value && $("f-country").value !== "ZZ" ? country($("f-country").value) + ", " : ""}${monthName(month)}`;
  $("finding-more").textContent = inMonth.length ? `${places > 1 ? `In ${plural(places, "country", "countries")}. ` : ""}${ai ? `${ai === 1 ? "AI was used, or may have been, in 1 of them." : `AI was used, or may have been, in ${ai} of them.`}` : "None is linked to AI so far."}` : filtered ? "Nothing matches your filters this month." : "Nothing on the calendar for this month yet.";

  $("month-name").textContent = monthName(month);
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
    other && el("button", { type: "button", onclick: () => go(other) }, `Go to ${monthName(other)}`), filtered && el("p", {}, "Try another month or clear the filters."), missing()));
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

const WHEN = { attack: "attacked", detected: "detected" };
const SURE = { confirmed: "Attack confirmed", reported: "Not confirmed by the organisation", claimed: "Only the attacker says so", denied: "Disputed" };
function causes(i) {
  const tags = [];
  if (i.ai === "confirmed") tags.push(["hot", "AI used"]);
  if (i.ai === "claimed") tags.push(["warm", "AI reported"]);
  if (i.group) tags.push(i.groupStatus === "confirmed" ? ["who", i.group] : ["open", `Claimed by ${i.group}`]);
  return tags;
}
function item(i) {
  const node = el("article", { class: "item" }, logo(i),
    el("h4", {}, i.org),
    el("p", { class: "where" }, `${country(i.country)}${i.started && i.started !== i.date ? `, ${WHEN[i.startedKind] || "attacked"} ${dayName(i.started, i.started.slice(0, 4) !== i.date.slice(0, 4))}` : ""}`),
    el("div", { class: "tags" }, el("span", { class: "sure " + i.status }, SURE[i.status]), causes(i).map(([c, t]) => el("span", { class: c }, t))),
    el("p", {}, i.summary),
    el("div", { class: "read" }, (i.sources || []).map((s) => {
      const href = publicUrl(s.url);
      return href && el("a", { href, target: "_blank", rel: "noopener noreferrer nofollow ugc" }, `Read at ${s.name || new URL(href).hostname}`);
    })),
    /^INC-\d{4}-\d+$/.test(i.record || "") && el("p", { class: "credit" }, i.auto ? "Shortened from " : "Also in ", el("a", { href: "https://www.incidentdetails.com/en/incident/" + i.record.toLowerCase(), target: "_blank", rel: "noopener noreferrer" }, `Incident Details ${i.record}`)));
  if (i.headline) node.append(el("p", { class: "credit" }, "Added automatically from a news headline."));
  if (reviewer) node.append(twoStep("Take down", `Take ${i.org} down?`, () => store.takeDown(i.id), "takedown quiet"));
  return node;
}
/** A button that asks once more in place before it acts. */
function twoStep(label, question, act, cls = "") {
  const b = el("button", { type: "button", class: cls }, label);
  let armed = 0;
  b.addEventListener("click", async () => {
    if (!armed) { b.textContent = question; armed = setTimeout(() => { armed = 0; b.textContent = label; }, 5000); return; }
    clearTimeout(armed); armed = 0; b.disabled = true;
    try { await act(); } catch (e) { b.disabled = false; b.textContent = e.message; }
  });
  return b;
}
/** Keeps the address in step with the picked country, so /sg can be shared. */
function address() {
  if (!store.paths) return;
  const c = $("f-country").value, to = c && c !== "ZZ" ? "/" + c.toLowerCase() : "/";
  if (location.pathname !== to) { history.pushState(null, "", to); document.title = c && c !== "ZZ" ? `Cyber attacks in ${country(c)} | ${NAME}` : `${NAME}: cyber attacks, day by day`; }
}
function pickDay(d) { chosen = d; room = PER_PAGE; draw(); if (d && matchMedia("(max-width:940px)").matches) { $("list-name").scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion:reduce)").matches ? "auto" : "smooth" }); } }
/** Shows a month, fetching it first. If another month is asked for meanwhile, the late answer is dropped. */
async function go(m, d = null, fresh = false) {
  month = m; chosen = d; room = PER_PAGE;
  $("month-name").textContent = monthName(m); $("grid").setAttribute("aria-busy", "true");
  try {
    const list = await store.month(m, fresh);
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
  const token = f["cf-turnstile-response"]?.value;
  if (store.turnstile && !token) { note.textContent = "Wait for the box above the button to say you're through, then send it again."; return; }
  $("s-send").disabled = true;
  try {
    await store.suggest(value, { turnstile: token });
    f.reset(); clearDraft();
    note.textContent = `Thank you. ${value.org} goes on the calendar once a reviewer has checked the article.`;
  } catch (e) { showErrors("s-", e.errors); note.textContent = e.message; }
  if (widget) globalThis.turnstile.reset(widget); // a token works once
  $("s-send").disabled = false;
}
const DRAFT = "suggest-draft";
const fields = () => [...$("suggest").elements].filter((x) => x.id && x.name && x.name !== "website");
const snapshot = () => Object.fromEntries(fields().map((x) => [x.id, x.type === "checkbox" ? x.checked : x.value]));
const restore = (d) => { for (const x of fields()) if (d && x.id in d) { if (x.type === "checkbox") x.checked = d[x.id]; else x.value = d[x.id]; } };
const saveDraft = () => { try { sessionStorage.setItem(DRAFT, JSON.stringify(snapshot())); } catch {} };
const clearDraft = () => { try { sessionStorage.removeItem(DRAFT); } catch {} };

// ---- Review ----
const jobs = new Map(); // id -> element, so typing in one job survives another arriving
const ago = (iso) => { const h = (Date.now() - Date.parse(iso)) / 36e5; return h < 1 ? "in the last hour" : h < 48 ? `${plural(Math.round(h), "hour")} ago` : `${Math.round(h / 24)} days ago`; };
const feedNote = () => !feed ? "" : feed.error ? `Automatic updates stopped: ${feed.error} The last good one was ${feed.checked ? ago(feed.checked) : "never"}. ` : `Automatic updates are working, last checked ${ago(feed.checked)}. `;
let feed = null, outlets = [];
function drawQueue() {
  $("pending").textContent = queue.length || "";
  $("nav-review").hidden = !reviewer; // reviewers sign in at #review, which the public pages don't point to
  $("signin").hidden = reviewer || !store.needsKey;
  $("queue").hidden = !reviewer;
  $("outlets").hidden = !reviewer || !store.outlets;
  $("r-lead").textContent = !reviewer ? (store.needsKey ? "Only reviewers can open the queue." : "Only this page's owner can review.")
    : feedNote() + (queue.length ? `${plural(queue.length, "report")} waiting. Nothing here is public.` : "No report is waiting.");
  for (const [id, node] of jobs) if (!queue.some((s) => s.id === id)) { node.remove(); jobs.delete(id); }
  for (const s of queue) if (!jobs.has(s.id)) { const node = job(s); jobs.set(s.id, node); $("queue").append(node); }
}
/** The trusted news outlets, with a form to add one. */
function drawOutlets() {
  $("o-list").replaceChildren(...outlets.map((o) => {
    const note = el("p", { role: "status" }), button = el("button", { type: "button" }, o.active ? "Pause" : "Resume");
    button.addEventListener("click", async () => { button.disabled = true; try { await store.outlets.turn(o.id, !o.active); } catch (e) { button.disabled = false; note.textContent = e.message; } });
    const state = !o.active ? "Paused." : o.error ? `Not working. ${o.error}` : !o.checked ? "Not checked yet." : o.seen ? `Working, newest headline ${ago(o.seen)}.` : "No headline from this outlet so far.";
    return el("li", {}, el("div", {}, el("b", {}, o.name), el("p", { class: o.active && o.error ? "warn" : "" }, `${state} ${o.feed ? "Read from its own feed." : "Read from GDELT's index of headlines."}`), note),
      el("div", { class: "acts" }, button, twoStep("Remove", `Remove ${o.name}?`, () => store.outlets.remove(o.id))));
  }));
}
function job(s) {
  const p = `r-${s.id}-`, news = publicUrl(s.news), logoUrl = publicUrl(s.logoUrl);
  const field = (name, label, control) => el("label", { for: p + name }, label, control);
  const input = (name, value, props = {}) => el("input", { id: p + name, value, ...props });
  const select = (name, value, options) => { const x = el("select", { id: p + name }, options.map(([v, t]) => el("option", { value: v }, t))); x.value = value; return x; };
  const cs = el("select", { id: p + "country" }, countryOptions(), el("option", { value: "ZZ" }, country("ZZ"))); cs.value = s.country;
  const summary = el("textarea", { id: p + "summary", rows: 3, maxlength: 500 }); summary.value = s.summary;
  const same = s.same || [];
  const read = el("input", { type: "checkbox", id: p + "read" }), note = el("p", { role: "status" });
  const publish = el("button", { type: "button", class: "go" }, "Publish");
  const node = el("section", { class: "job" },
    el("div", { class: "fresh" }, logo({ org: s.org, ai: s.ai ? "claimed" : "none" }), el("h2", {}, s.org)),
    el("div", { class: "facts" },
      el("p", {}, "Article: ", news ? el("a", { href: news, target: "_blank", rel: "noopener noreferrer nofollow" }, news) : "not a safe address"),
      s.from ? el("p", {}, `${s.from}'s headline: "${s.headline}"`) : el("p", {}, `Logo: ${logoUrl || "not a safe address"}`),
      same.length > 0 && el("p", { class: "warn" }, `Possible repeat: ${same.map((i) => `${i.org}, ${dayName(i.date, true)}${i.gone ? " (taken down)" : ""}`).join("; ")}.`)),
    el("div", { class: "two" },
      field("org", "Company or public body", input("org", s.org, { maxlength: 100 })), field("country", "Country", cs),
      field("date", "Day the news reported it", input("date", s.date, { type: "date", max: today })),
      field("started", "Earlier day, if known", input("started", s.started || "", { type: "date", max: today })),
      field("startedKind", "What that earlier day was", select("startedKind", s.startedKind || "attack", KINDS.map((k) => [k, k === "attack" ? "The attack" : "Its discovery"]))),
      field("status", "How sure is it?", select("status", "", [["", "Choose from the article"], ...Object.entries(SURE)])),
      field("ai", "AI", select("ai", s.ai ? "claimed" : "none", [["none", "Not mentioned as a cause"], ["claimed", "Reported or suspected"], ["confirmed", "Confirmed by the organisation or an authority"]])),
      field("group", "Hacking group", input("group", s.group, { maxlength: 60 })),
      field("groupStatus", "How the group is known", select("groupStatus", s.group ? "claimed" : "none", [["none", "No group named"], ["claimed", "The group claims it"], ["confirmed", "Named by the organisation, police or a security firm"]]))),
    field("summary", "Summary", summary),
    field("name", "Name of the news site", input("name", s.from || (news ? new URL(news).hostname.replace(/^www\./, "") : ""), { maxlength: 60 })),
    el("label", { class: "tick", for: p + "read" }, read, el("span", {}, "I read the article and it supports this entry")),
    note,
    el("div", { class: "acts" }, publish, twoStep("Reject", "Reject for good?", () => store.reject(s.id))));
  publish.addEventListener("click", async () => {
    note.textContent = "";
    const v = (k) => node.querySelector("#" + CSS.escape(p + k)).value;
    const { value, errors } = checkIncident({ ...Object.fromEntries(["org", "country", "date", "started", "startedKind", "status", "ai", "group", "groupStatus", "summary"].map((k) => [k, v(k)])), sources: [{ url: s.news, name: v("name") }] });
    showErrors(p, errors);
    if (errors) { note.textContent = errors.sources || "Check the marked fields."; return; }
    if (!read.checked) { note.textContent = "Read the article first, then tick the box."; read.focus(); return; }
    publish.disabled = true;
    try { await store.publish(s.id, { ...value, logoUrl: logoUrl || "" }); }
    catch (e) { publish.disabled = false; note.textContent = e.message; }
  });
  return node;
}

// ---- Pages ----
function route() {
  const at = location.hash.slice(1), page = ["suggest", "review"].includes(at) ? at : "calendar";
  if (/^\d{4}-\d\d-\d\d$/.test(at) && loaded && chosen !== at) go(at.slice(0, 7), at); // calendar entries link to their day
  for (const p of ["calendar", "suggest", "review"]) $(p + "-page").hidden = p !== page;
  document.querySelectorAll("nav a").forEach((a) => a.getAttribute("href") === "#" + page ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  if (asked !== null && asked !== page) scrollTo(0, 0);
  asked = page;
  if (page === "suggest") check();
}

/** Cloudflare Turnstile, loaded only when someone opens the form and only when the site has its keys. */
let widget = null;
function check() {
  if (!store.turnstile || widget !== null) return;
  widget = "";
  const s = el("script", { src: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", async: true });
  s.addEventListener("load", () => { widget = globalThis.turnstile.render("#turnstile", { sitekey: store.turnstile, action: "suggest", size: "flexible" }); });
  s.addEventListener("error", () => { widget = null; $("s-note").textContent = "The check for real visitors didn't load. If you block scripts, allow challenges.cloudflare.com and reload."; });
  document.head.append(s);
}

$("s-country").replaceChildren(...countryOptions());
$("s-date").max = $("s-started").max = today;
$("subscribe").hidden = !store.calendar;
$("foot-note").textContent = store.note; $("foot-note").hidden = !store.note;
fillFilters();
for (const id of ["f-text", "f-country", "f-cause"]) $(id).addEventListener("input", () => { chosen = null; room = PER_PAGE; draw(); if (id === "f-country") address(); });
$("f-clear").addEventListener("click", () => { for (const id of ["f-text", "f-country", "f-cause"]) $(id).value = ""; chosen = null; draw(); address(); $("f-text").focus(); });
$("prev").addEventListener("click", () => go(shift(month, -1)));
$("next").addEventListener("click", () => go(shift(month, 1)));
$("whole").addEventListener("click", () => pickDay(null));
$("suggest").addEventListener("submit", send);
$("suggest").addEventListener("input", () => { saveDraft(); globalThis.claude?.hot?.snapshot?.(() => ({ draft: snapshot() })); });
$("o-form").addEventListener("submit", async (e) => {
  e.preventDefault(); const note = $("o-note"), v = { name: $("o-name").value, hosts: $("o-hosts").value, feed: $("o-feed").value };
  note.textContent = ""; showErrors("o-", {});
  try { await store.outlets.add(v); $("o-form").reset(); note.textContent = `${v.name} is on the list. Its headlines come in with the next update.`; } catch (x) { showErrors("o-", x.errors); note.textContent = x.message; }
});
$("signin").addEventListener("submit", async (e) => {
  e.preventDefault(); $("r-signin-note").textContent = "";
  try { await store.signIn($("r-key").value); $("r-key").value = ""; } catch (x) { $("r-signin-note").textContent = x.message; }
});
addEventListener("hashchange", route);
addEventListener("popstate", () => { // back and forward
  const c = /^\/([a-z]{2})$/.exec(location.pathname)?.[1]?.toUpperCase() || "";
  if (store.paths && loaded && c !== $("f-country").value) { wanted = c; fillFilters(); chosen = null; room = PER_PAGE; draw(); }
});
try { restore(JSON.parse(sessionStorage.getItem(DRAFT))); } catch {}
globalThis.claude?.hot?.ready?.((d) => d?.draft && restore(d.draft));
route(); drawQueue();
$("cal-copy").addEventListener("click", async () => {
  const box = $("cal-link"), note = $("cal-note");
  try { await navigator.clipboard.writeText(box.value); note.textContent = "Link copied."; } catch { box.select(); note.textContent = "Press and hold the link to copy it."; }
});
store.start({
  index(i) {
    const first = !loaded; index = i;
    const days = i.checked ? (Date.now() - Date.parse(i.checked)) / 864e5 : 0;
    $("fresh-note").textContent = !i.checked ? "" : days > 1.5 ? `New attacks haven't come in for ${Math.round(days)} days, so the calendar may be behind.` : `New attacks are added automatically. Last checked ${ago(i.checked)}.`;
    if (!first) return go(month, chosen, true);
    const at = /^#(\d{4}-\d\d)-\d\d$/.exec(location.hash);
    if (at) return go(at[1], location.hash.slice(1));
    return go(i.months[month] ? month : Object.keys(i.months).sort().pop() || month);
  },
  queue(list, state, papers) { queue = list; feed = state || null; outlets = papers || []; drawQueue(); drawOutlets(); },
  reviewer(yes) { reviewer = yes; drawQueue(); draw(); },
  problem,
});
