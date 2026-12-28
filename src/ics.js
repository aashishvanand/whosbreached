// A calendar people can subscribe to (iCalendar, RFC 5545). Every entry lasts all day, shows the person as free and
// has no alert. A busy day becomes one entry, so a subscription never puts more than MOST lines on a day.
import { NAME, HOST } from "../public/site.js";
const MOST = 3, DAYS = 90, LISTED = 40;

// A calendar must hold at least one part, so one with nothing to show holds a time zone.
const EMPTY = ["BEGIN:VTIMEZONE", "TZID:Etc/UTC", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "TZNAME:UTC", "END:STANDARD", "END:VTIMEZONE"];

const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
/** Lines may hold 75 bytes; longer ones go on after a line break and a space, never inside a character. */
export function fold(line) {
  const enc = new TextEncoder(); let out = "", room = 75;
  for (const ch of line) { const n = enc.encode(ch).length; if (n > room) { out += "\r\n "; room = 74; } out += ch; room -= n; }
  return out;
}
const plain = (d) => d.replaceAll("-", "");
const next = (d) => plain(new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10));
const stamp = (iso) => iso.replace(/[-:]/g, "").replace(/\.\d+/, "");
const country = (c) => { if (c === "ZZ") return "Country not given"; try { return new Intl.DisplayNames(["en"], { type: "region" }).of(c); } catch { return c; } };
const cause = (i) => [i.ai === "none" ? "" : i.ai === "confirmed" ? "AI used" : "AI reported", i.group && (i.groupStatus === "confirmed" ? i.group : `claimed by ${i.group}`)].filter(Boolean).join(", ");
const SURE = { confirmed: "Confirmed", verified: "Data verified by Have I Been Pwned", reported: "Reported, not confirmed", claimed: "Claimed by the attacker only", denied: "Disputed" };

export const wants = ({ country: c = "", cause: k = "" }) => (i) => (!c || i.country === c) && (!k || (k === "ai" ? i.ai !== "none" : k === "group" ? !!i.group : false));
export const oldest = (now) => new Date(now - DAYS * 864e5).toISOString().slice(0, 10);

export function calendar(list, filter, { now = Date.now() }) {
  const from = oldest(now), scope = [filter.country && country(filter.country), filter.cause === "ai" && "AI", filter.cause === "group" && "hacking groups"].filter(Boolean).join(", ");
  const days = new Map();
  for (const i of list) if (i.date >= from && wants(filter)(i)) days.set(i.date, [...(days.get(i.date) || []), i]);
  const event = (uid, date, rev, changed, title, body, url) => ["BEGIN:VEVENT", `UID:${uid}@${HOST}`, `DTSTAMP:${stamp(changed)}`, `LAST-MODIFIED:${stamp(changed)}`, ...(rev == null ? [] : [`SEQUENCE:${rev}`]),
    `DTSTART;VALUE=DATE:${plain(date)}`, `DTEND;VALUE=DATE:${next(date)}`, `SUMMARY:${esc(title)}`, `DESCRIPTION:${esc(body)}`, `URL:${url}`, "TRANSP:TRANSPARENT", "CLASS:PUBLIC", "STATUS:CONFIRMED", "END:VEVENT"];
  const page = (d) => `https://${HOST}/${(filter.country || "all").toLowerCase()}#${d}`;
  const events = [...days].sort((a, b) => b[0].localeCompare(a[0])).flatMap(([date, all]) => {
    all.sort((a, b) => (b.ai !== "none") - (a.ai !== "none") || !!b.logo - !!a.logo || a.org.localeCompare(b.org));
    if (all.length <= MOST) return all.map((i) => event(i.id, date, i.rev, i.changed, `${i.org}: cyber attack`,
      [`${country(i.country)}. ${SURE[i.status]}.${cause(i) ? ` Cause: ${cause(i)}.` : ""}`, i.summary, ...i.sources.map((s) => s.url)].join("\n\n"), page(date)));
    const lines = all.slice(0, LISTED).map((i) => `${i.org} (${country(i.country)})${cause(i) ? `: ${cause(i)}` : ""}`);
    if (all.length > LISTED) lines.push(`and ${all.length - LISTED} more`);
    return [event(`day-${date}-${filter.country || "all"}-${filter.cause || "all"}`, date, null, all.map((i) => i.changed).sort().pop(), `${all.length} cyber attacks reported`, [...lines, "", `Read about them: ${page(date)}`].join("\n"), page(date))];
  });
  const name = scope ? `${NAME}: ${scope}` : NAME;
  return ["BEGIN:VCALENDAR", "VERSION:2.0", `PRODID:-//${HOST}//${NAME}//EN`, "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `NAME:${esc(name)}`, `X-WR-CALNAME:${esc(name)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H", ...(events.length ? events.flat() : EMPTY), "END:VCALENDAR"].map(fold).join("\r\n") + "\r\n";
}
