// Puts in the large attacks from the breach registers of US authorities (data/notices.json, made by scripts/notices.mjs).
// It happens once for each BATCH: these are facts from public records, looked up by hand, not a list that is read again.
import { checkIncident, normalOrg } from "../public/validate.js";
import { COLUMNS, monthOf } from "./entries.js";
import { mergeSources } from "./feed.js";
import { twinOf } from "./hibp.js";
import NOTICES from "../data/notices.json" with { type: "json" };

const NAME = "notices", BATCH = "1"; // raise it when the file has new notices; those that are in already stay as they are
const PLACES = {
  HHS: { name: "US health department (HHS)", told: "the US health department", where: "", url: "https://ocrportal.hhs.gov/ocr/breach/breach_report.jsf" },
  WA: { name: "Washington State Attorney General", told: "the Washington State Attorney General", where: " in Washington State", url: "https://www.atg.wa.gov/data-breach-notifications" },
  HI: { name: "Hawaii Office of Consumer Protection", told: "Hawaii's Office of Consumer Protection", where: " in Hawaii", url: "https://cca.hawaii.gov/ocp/notices/security-breach/" },
};
const sourceOf = ({ from, link }) => ({ url: link || PLACES[from].url, name: PLACES[from].name });

/** One notice as an entry. It says only what the register says, in the register's own terms. */
export function toEntry(n, now = Date.now()) {
  const p = PLACES[n.from], what = n.ransom ? "a ransomware attack" : { HHS: "a hacking or IT incident", WA: "a cyberattack", HI: "a case of hackers or unauthorized access" }[n.from];
  const { value, errors } = checkIncident({
    org: n.org, country: "US", date: n.date, started: n.started || "", startedKind: n.started ? "attack" : "", status: "confirmed", ai: "none", group: "", groupStatus: "none",
    summary: `${n.org} reported ${what} to ${p.told}. It affected ${n.people.toLocaleString("en-US")} people${p.where}, the register says.${n.vendor ? " A company that handles data for it was involved." : ""}`,
    sources: [sourceOf(n), ...(n.also || []).map(sourceOf)],
  }, now);
  if (errors) throw new Error(`${n.record}: ${JSON.stringify(errors)}`);
  return value;
}

export async function readNotices(env, { list = NOTICES, batch = BATCH, now = Date.now() } = {}) {
  if ((await env.DB.prepare("SELECT cursor FROM feeds WHERE name = ?").bind(NAME).first())?.cursor === batch) return "in already";
  const at = new Date(now).toISOString(), rows = [], work = [], months = [], tally = { added: 0, joined: 0, "listed already": 0 };
  const { results: others } = await env.DB.prepare("SELECT id, org, org_key, country, date, started, sources, gone, record FROM incidents WHERE country IN ('US', 'ZZ') AND gone != 'feed'").all();
  const known = new Set(others.map((o) => o.record));
  for (const n of list) {
    const v = toEntry(n, now), row = { id: n.record.toLowerCase(), org: v.org, org_key: normalOrg(v.org), country: v.country, date: v.date, started: v.started, started_kind: v.startedKind, status: v.status, ai: v.ai, grp: v.group, grp_status: v.groupStatus, summary: v.summary, sources: JSON.stringify(v.sources), logo: "", origin: "notice", record: n.record, rev: 0, changed: at };
    if (known.has(n.record)) { tally["listed already"]++; continue; }
    const twin = twinOf(row, others.filter((o) => !/^(HHS|WA|HI)-/.test(o.record || ""))); // the file itself holds no attack twice
    if (!twin) { rows.push(row); months.push(row.date); tally.added++; continue; }
    const sources = JSON.stringify(mergeSources(JSON.parse(twin.sources), v.sources));
    if (twin.gone || sources === twin.sources) { tally["listed already"]++; continue; } // a take-down here stays one
    work.push(env.DB.prepare("UPDATE incidents SET sources = ?, rev = rev + 1, changed = ? WHERE id = ? AND gone = ''").bind(sources, at, twin.id));
    twin.sources = sources; months.push(twin.date); tally.joined++;
  }
  for (let i = 0; i < rows.length; i += 200) work.push(env.DB.prepare(`INSERT OR IGNORE INTO incidents (${COLUMNS.join(", ")}) SELECT ${COLUMNS.map((c) => `json_extract(value, '$.${c}')`).join(", ")} FROM json_each(?)`).bind(JSON.stringify(rows.slice(i, i + 200))));
  await env.DB.batch([...work, env.DB.prepare("INSERT OR IGNORE INTO dirty (month) SELECT value FROM json_each(?)").bind(JSON.stringify([...new Set(months.map(monthOf))])), env.DB.prepare("INSERT INTO feeds (name, cursor, ok_at) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET cursor = ?2, ok_at = ?3").bind(NAME, batch, at)]);
  return { tally };
}
