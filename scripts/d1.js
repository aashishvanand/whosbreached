// The site's database, reached through the Wrangler login on this computer. It answers like the Worker's own binding, so
// the same code can write entries from both. No shell is involved, and every value goes in as a quoted literal.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export function literal(v) {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("That number can't be stored."); return String(v); }
  if (typeof v !== "string") throw new Error("Only text and numbers can be stored.");
  if (v.includes("\0")) throw new Error("That text can't be stored.");
  return `'${v.replaceAll("'", "''")}'`;
}
/** Puts the values in place of ? and ?1, but never inside a quoted piece of the statement itself. */
export function fill(sql, args) {
  let next = 0;
  return sql.replace(/'(?:[^']|'')*'|\?(\d+)?/g, (all, n) => {
    if (all[0] === "'") return all;
    const at = n ? n - 1 : next++;
    if (at >= args.length) throw new Error("A value is missing.");
    return literal(args[at]);
  });
}

function wrangler(args) {
  return new Promise((resolve, reject) => execFile(process.execPath, [join(ROOT, "node_modules/wrangler/bin/wrangler.js"), ...args], { cwd: ROOT, maxBuffer: 64e6, timeout: 60_000 }, (error, out, err) => {
    if (!error) return resolve(out);
    let why = ""; try { why = JSON.parse(out).error?.text; } catch {}
    reject(new Error(why || String(err || out || error.message).replace(/\u001b\[[\d;]*m/g, "").trim().split("\n").filter(Boolean).slice(0, 4).join(" ")));
  }));
}

export function database({ local = false, run = wrangler } = {}) {
  const ask = async (sql) => JSON.parse(await run(["d1", "execute", "whosbreached", local ? "--local" : "--remote", "--json", "--command=" + sql]));
  const prepare = (sql, args = []) => ({
    get text() { return fill(sql, args); },
    bind: (...values) => prepare(sql, values),
    async all() { return { results: (await ask(this.text))[0]?.results || [] }; },
    async first() { return (await this.all()).results[0] ?? null; },
    async run() { await ask(this.text); return {}; },
  });
  return { prepare, batch: async (list) => { if (list.length) await ask(list.map((s) => s.text).join(";\n")); } };
}
