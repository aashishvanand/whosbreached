// Talks to the Worker. The private preview swaps this file for preview/store.js.
let key = "";
try { key = sessionStorage.getItem("reviewer-key") || ""; } catch {}

async function call(path, options = {}) {
  let res;
  try {
    res = await fetch(path, { ...options, headers: { "content-type": "application/json", ...(options.key ? { authorization: "Bearer " + key } : {}) } });
  } catch { throw new Error("The site can't be reached. Check your connection and try again."); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.message || "That didn't work. Try again."), { errors: body.errors, code: res.status });
  return body;
}
const post = (path, data, secret) => call(path, { method: "POST", body: JSON.stringify(data), key: secret });

const months = new Map();
export const store = {
  needsKey: true,
  note: "",
  paths: true, // each country has its own address
  turnstile: document.body.dataset.turnstile || "",
  calendar: ({ country, cause }) => { const u = new URL(country ? `/${country.toLowerCase()}.ics` : "/calendar.ics", location.origin); if (cause) u.searchParams.set("cause", cause); return u.href; },
  async start({ index, queue, reviewer, problem }) {
    this.reload = async () => { months.clear(); await index(await call("/api/calendar", key ? { cache: "no-cache" } : {})); };
    this.loadQueue = async () => { const r = await call("/api/review", { key: true }); queue(r.suggestions, r.feed, r.outlets); reviewer(true); };
    if (key) await this.loadQueue().catch(() => { key = ""; reviewer(false); });
    try { await this.reload(); } catch (e) { problem(e.message); }
  },
  /** One month of entries. A reviewer gets it straight from the database. */
  month(m) {
    if (!months.has(m)) months.set(m, call("/api/calendar/" + m, key ? { key: true, cache: "no-store" } : {}).then((r) => r.incidents || r, (e) => { months.delete(m); throw e; }));
    return months.get(m);
  },
  async signIn(value) {
    key = value.trim();
    try { await this.loadQueue(); } catch (e) { key = ""; throw e; }
    try { sessionStorage.setItem("reviewer-key", key); } catch {}
    await this.reload();
  },
  suggest: (value, extra) => post("/api/suggestions", { ...value, ...extra }),
  async publish(id, incident) { const r = await post(`/api/review/${id}/publish`, incident, true); await this.reload(); await this.loadQueue(); return r; },
  async reject(id) { await post(`/api/review/${id}/reject`, {}, true); await this.loadQueue(); },
  outlets: {
    async add(value) { await post("/api/outlets/new/add", value, true); await store.loadQueue(); },
    async turn(id, active) { await post(`/api/outlets/${id}/switch`, { active }, true); await store.loadQueue(); },
    async remove(id) { await post(`/api/outlets/${id}/remove`, {}, true); await store.loadQueue(); },
  },
  async takeDown(id) { await post(`/api/incidents/${id}/take-down`, {}, true); await this.reload(); },
};
