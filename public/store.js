// Talks to the Worker. The private preview swaps this file for preview/store.js.
async function call(path, options = {}) {
  let res;
  try { res = await fetch(path, { ...options, headers: { "content-type": "application/json" } }); } catch { throw new Error("The site can't be reached. Check your connection and try again."); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.message || "That didn't work. Try again."), { errors: body.errors, code: res.status });
  return body;
}

const months = new Map();
export const store = {
  note: "",
  paths: true, // each country has its own address
  turnstile: document.body.dataset.turnstile || "",
  calendar: ({ country, cause }) => { const u = new URL(country ? `/${country.toLowerCase()}.ics` : "/calendar.ics", location.origin); if (cause) u.searchParams.set("cause", cause); return u.href; },
  async start({ index, problem }) { try { await index(await call("/api/calendar")); } catch (e) { problem(e.message); } },
  month(m) {
    if (!months.has(m)) months.set(m, call("/api/calendar/" + m).catch((e) => { months.delete(m); throw e; }));
    return months.get(m);
  },
  correct: (value, extra) => call("/api/corrections", { method: "POST", body: JSON.stringify({ ...value, ...extra }) }),
  suggest: (value, extra) => call("/api/suggestions", { method: "POST", body: JSON.stringify({ ...value, ...extra }) }),
};
