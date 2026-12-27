// Stand-ins for the Worker's database and KV store, so the tests need nothing but Node 22.
import { DatabaseSync } from "node:sqlite";
import { SCHEMA } from "../../src/schema.js";

class Statement {
  constructor(db, sql, args = []) { Object.assign(this, { db, sql, args }); }
  bind(...args) { return new Statement(this.db, this.sql, args); }
  get plain() { const names = [...this.sql.matchAll(/\?(\d+)/g)]; return names.length ? [this.sql.replace(/\?\d+/g, "?"), names.map((m) => this.args[m[1] - 1])] : [this.sql, this.args]; }
  async all() { const [sql, args] = this.plain; return { results: this.db.prepare(sql).all(...args).map((r) => ({ ...r })) }; }
  async first() { return (await this.all()).results[0] ?? null; }
  async run() { const [sql, args] = this.plain; this.db.prepare(sql).run(...args); return {}; }
}
export function testEnv(extra = {}) {
  const db = new DatabaseSync(":memory:"), kv = new Map();
  for (const s of SCHEMA) db.exec(s);
  return {
    DB: { prepare: (sql) => new Statement(db, sql), async batch(list) { db.exec("BEGIN"); try { for (const s of list) await s.run(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } } },
    DATA: {
      kv, async put(k, value, o = {}) { kv.set(k, { value, metadata: o.metadata ?? null }); }, async delete(k) { kv.delete(k); },
      async get(k, type) { const v = kv.get(k)?.value ?? null; return v != null && (type === "json" || type?.type === "json") ? JSON.parse(v) : v; },
      async getWithMetadata(k) { return kv.get(k) ?? { value: null, metadata: null }; },
    },
    FEED_URL: "https://feed.test/api/v1", FEED_FROM: "2026-12-01", FEED_REQUESTS: "45", AGENT: "test", ...extra,
  };
}
/** A feed that answers like Incident Details does. `records` are full records, in the order they changed. */
export function testFeed(records) {
  const f = { records, asked: [], broken: null };
  f.fetcher = async (address) => {
    const u = new URL(address); f.asked.push(u.pathname + u.search);
    if (f.broken) return f.broken();
    if (u.pathname.endsWith("/changes")) {
      const from = /~(\d+)$/.exec(u.searchParams.get("since"))?.[1] ?? 0, page = f.records.slice(+from, +from + +u.searchParams.get("limit"));
      return Response.json({ license: "CC-BY-4.0", more: +from + page.length < f.records.length, next: `t~${+from + page.length}`, items: page.map((r) => ({ id: r.id, state: r.state, disclosed: r.dates?.disclosed, confidence: r.classification?.confidence })) });
    }
    const r = f.records.findLast((x) => x.id === u.pathname.split("/").pop());
    return r ? Response.json(r) : new Response("", { status: 404 });
  };
  return f;
}
let n = 0;
export const record = (o = {}) => ({
  id: `INC-2026-${String(++n).padStart(5, "0")}`, state: "published", license: "CC-BY-4.0", title: "Example Corp: attackers copied customer data",
  summary: "Example Corp said on 5 December 2026 that attackers had broken into its systems and copied customer data.",
  classification: { confidence: "confirmed", causes: [], actorType: "unknown", vector: "unknown", impact: "data-theft" },
  references: ["https://news.example.com/story"], actors: [], ...o,
  dates: { disclosed: "2026-12-05", occurred: null, ...o.dates }, victim: { name: "Example Corp", countries: ["SG"], ...o.victim },
});
