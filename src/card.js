// Draws the picture that social sites show with a link to a country: a PNG of 1200 by 630 dots. The Worker has no
// browser and no fonts, so scripts/letters.py drew every letter beforehand. This puts them on the background and packs it.
import LETTERS from "../data/letters.json" with { type: "json" };

const { width: W, height: H, palette, fonts } = LETTERS;
const COLOURS = Uint8Array.from(palette.join("").match(/../g), (x) => parseInt(x, 16));
const LEFT = 70, ROOM = 550; // the words stand left of the calendar
const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
function unpack(s) {
  const raw = atob(s), bytes = new Uint8Array(raw.length); for (let n = 0; n < raw.length; n++) bytes[n] = raw.charCodeAt(n);
  return through(bytes, new DecompressionStream("deflate"));
}
let parts; // unpacked once, then kept for as long as this Worker lives

/** The text in letters that we have: "Škoda" stays or becomes "Skoda". Null when some can't be shown, as in "Сбербанк". */
function letters(font, s) {
  const { glyphs } = fonts[font], all = [...s.normalize("NFC")].flatMap((c) => glyphs[c] ? [c] : [...c.normalize("NFKD").replace(/\p{M}/gu, "")]);
  return all.length && all.every((c) => glyphs[c]) ? all : null;
}
const space = (font, a, b) => fonts[font].kern[a + b] || 0;
const wide = (font, s) => letters(font, s).reduce((x, c, n, all) => x + fonts[font].glyphs[c][4] + space(font, all[n - 1], c), 0);

/** The words as they will be drawn. A word can be a lone accent, which leaves nothing. */
const words = (font, s) => (letters(font, s) || []).join("").split(" ").filter(Boolean);
/** Breaks a text into lines that fit, or answers null when it needs more than `most`. */
export function lines(font, s, most) {
  const all = words(font, s), out = []; if (!all.length) return null;
  for (const word of all) {
    const longer = out.length ? `${out.at(-1)} ${word}` : word; if (out.length && wide(font, longer) <= ROOM) out[out.length - 1] = longer; else out.push(word);
  }
  return out.length <= most && out.every((l) => wide(font, l) <= ROOM) ? out : null;
}
/** As many names as fit, whole ones only. */
export function naming(names, most = 3) {
  const some = []; let best = null;
  for (const n of names.map((n) => words("small", n).join(" ")).filter(Boolean)) { if (some.length === most) break; const fits = lines("small", `Latest confirmed: ${[...some, n].join(", ")}`, 2); if (fits) { some.push(n); best = fits; } }
  return best || [];
}

function write(dots, ink, font, s, y) {
  const all = letters(font, s); let pen = LEFT;
  all.forEach((c, n) => {
    pen += space(font, all[n - 1], c); const [dx, dy, w, h, step, from] = fonts[font].glyphs[c], x = Math.round(pen) + dx;
    for (let r = 0; r < h; r++) for (let k = 0, at = (y + dy + r) * (W + 1) + 1 + x; k < w; k++) dots[at + k] = Math.max(dots[at + k], ink[from + r * w + k]); // each row starts with one byte for the PNG
    pen += step;
  });
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function chunk(name, data) {
  const out = new Uint8Array(data.length + 12), view = new DataView(out.buffer); let crc = -1;
  view.setUint32(0, data.length); out.set(new TextEncoder().encode(name), 4); out.set(data, 8);
  for (let n = 4; n < data.length + 8; n++) crc = CRC[(crc ^ out[n]) & 255] ^ (crc >>> 8);
  view.setUint32(data.length + 8, ~crc); return out;
}

/** `title` is the country, `facts` one or two short lines, `names` the organisations for the last lines. */
export async function card(title, facts, names) {
  parts ??= Promise.all([unpack(LETTERS.picture), unpack(LETTERS.ink)]).catch((e) => { parts = null; throw e; });
  const [picture, ink] = await parts, dots = new Uint8Array((W + 1) * H);
  for (let y = 0; y < H; y++) dots.set(picture.subarray(y * W, (y + 1) * W), y * (W + 1) + 1);
  const huge = lines("huge", title, 2), head = huge || lines("large", title, 3) || [], step = huge ? 88 : 64, last = naming(names);
  write(dots, ink, "brand", "Who's Breached", 106);
  let y = Math.round((last.length ? 300 : 330) - (head.length * step + 24 + facts.length * 46) / 2) + (huge ? 70 : 50);
  for (const l of head) { write(dots, ink, huge ? "huge" : "large", l, y); y += step; }
  y += huge ? -16 : 4; for (const l of facts) { write(dots, ink, "text", l, y); y += 46; }
  last.forEach((l, n) => write(dots, ink, "small", l, 544 - (last.length - 1 - n) * 36));
  const size = new Uint8Array(13), view = new DataView(size.buffer); view.setUint32(0, W); view.setUint32(4, H); size.set([8, 3], 8); // one byte a dot, which picks a colour from the palette
  const bytes = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk("IHDR", size), chunk("PLTE", COLOURS), chunk("IDAT", await through(dots, new CompressionStream("deflate"))), chunk("IEND", new Uint8Array())];
  return new Uint8Array(await new Blob(bytes).arrayBuffer());
}
