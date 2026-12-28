// Reads one news headline and says who was attacked, or that it can't tell. Plain rules, no AI model: a headline
// can't talk it into anything, it costs nothing, and the same headline always gives the same answer.
import { text } from "../public/validate.js";

const EVENT = String.raw`(?:(?:data|security|cyber(?:security)?|network|privacy) (?:breach|leak|incident|intrusion|event|theft)|(?:data )?breach|cyber-?\s?attacks?|ransomware(?: attack)?|hack|(?:cyber|security) incident)`;
const GAP = String.raw`((?:(?!(?:after|hackers?|attackers?|claims?|no|not|that|of|by|on|at|in|and|as|over|fix|plans?|deal|new-look)\b)[^\s,;:]+ ){0,4}?)`;
const OWN = [
  new RegExp(String.raw`^(.+?) (?:has |have )?(?:finally |now |also )?(?:confirm|disclos|admit|acknowledg|reveal)(?:s|es|ed|e)? (?:that )?${GAP}${EVENT}\b(.*)$`, "i"),
  new RegExp(String.raw`^(.+?) (?:warn|notif|alert)(?:s|ies|ied|ed|y)? (?:(?:its )?(?:customers|users|clients|patients|members|staff|employees|students|people) )?(?:of|about) ${GAP}${EVENT}\b(.*)$`, "i"),
  new RegExp(String.raw`^(.+?) (?:says|said) ${GAP}${EVENT} (?:has |had |may have )?((?:expos|affect|impact|compromis|hit|led|leak|disrupt)\w*\b.*)$`, "i"),
];
OWN.push(new RegExp(String.raw`^(.+?) reports? ((?:an? |new |its? )*)${EVENT}\b(.*)$`, "i"));
const LOST = String.raw`(?:(?:some|its|our|many|most|the|of|all|customers?|users?|clients?|patients?|members?|employees?|staff|personal|private|sensitive|financial|health|account|shoppers?|passengers?|app|loyalty|\w+s'|\w+'s) )*(?:data|info|information|details|records) (?:was |were |have been |has been |may have been )?(?:stolen|exposed|leaked|accessed|taken|compromised)`;
const SAID = new RegExp(String.raw`^(.+?) (?:says|said|confirms|admits|discloses|reveals) ${LOST}\b(.*)$`, "i"); // "Fidelity says customer data stolen in cyber-attack"
const THEIRS = new RegExp(String.raw`^(.+?) ${LOST} (?:in|after|by) (?:\S+ ){0,3}?(?:${EVENT}|hackers|attackers)\b(.*)$`, "i"); // "Aspial Lifestyle app user data exposed in cyber incident"
const WITHIN = new RegExp(String.raw`\b(?:data|info|information|details|records)\b.* (?:stolen|exposed|leaked|accessed|taken|compromised) in (?:the )?(.+?) (?:cyber |data |security )?(?:breach|hack|cyber-?attack|cyber incident)()$`, "i"); // "... accessed in NHG Health breach"
const HIT = new RegExp(String.raw`^(.+?) (?:(?:has |have )?suffer(?:s|ed)|(?:was |is |gets? )?(?:hit|struck|rocked|crippled|disrupted|targeted|caught up) (?:by|in)|falls victim to) ${GAP}${EVENT}\b(.*)$`, "i");
const NOUN = new RegExp(String.raw`^(.+?) (?:data |security |cyber |third-party )*(?:breach|hack|cyber-?attack|ransomware attack) (?:(?:may |could )?(?:expos|affect|impact|compromis|leak|disrupt)\w*)\b(.*)$`, "i");
// What came of an attack: often a follow-up, sometimes to an old one, so these always wait for a person.
const RESULT = String.raw`(?:prompt|trigger|caus|drain|halt|cost|forc)\w*|leads? to|led to|leaves|left`;
const INCIDENT = String.raw`(?:(?:data|security|cyber(?:security)?) )*(?:breach|hack|cyber-?\s?attack|cyber-?hack|ransomware attack|incident)`;
const AFTER = new RegExp(String.raw`^(.+?) (?=\S*(?:cyber|data|security|ransom|breach|hack))${INCIDENT}(?: incident)?(?:: | (?:${RESULT}|affects?|impacts?)\b)(.*)$`, "i"); // "Maybank cyberattack prompts branch queues"
const AT = new RegExp(String.raw`^(?:major |massive |huge |new )?${EVENT} (?:at|on) (.+?) ((?:expos|affect|impact|compromis|leak|disrupt|forc|shut|hit)\w*\b.*|(?:${RESULT})\b.*)$`, "i");

// Old news, court cases, products and opinions: never an attack to list.
const NEVER = /\b(settle(s|d|ment)?|fin(e|es|ed) (?:\S+ ){0,5}(\$|€|£|\d|for|over)|record fine|breach fine|pays|payout|law ?suits?|sues?|sued|class.action|sentenc\w+|jail\w*|arrest\w*|pleads?|guilty|charged|extradit\w+|den(y|ies|ied)|refut\w+|hoax|drills?|exercise|simulat\w+|tabletop|acquir\w+|acquisition|raises|funding|how to|last year|explain\w*|podcast|webinar|opinion|years? (ago|later|after)|anniversary|takes? down|seiz\w+|patch(es|ed)?|vulnerabilit\w+|flaws?|zero-days?|CVE-\d+|survey|report:|study|trends?|predictions?|roundup|in other news|week in)\b|\?\s*$/i;
const UNSURE = /\b(alleged\w*|claim(s|ed|ing)?|possibl[ey]|potential\w*|suspected|rumou?r\w*|investigat\w+|prob(es|ing)|reportedly|unverified|threat(en|ens|ened)?)\b/i;
// People who often report on attacks against others, so the name in front isn't enough.
const TELLS = /^(the )?(FBI|CISA|NSA|NCSC|CSA|ENISA|DHS|HHS|SEC|ICO|CNIL|Europol|Interpol|Police|Treasury|Senate|Congress|Pentagon|White House|Justice Department|Government|Parliament|Regulators?|Ministry|Have I Been Pwned|HIBP|Troy Hunt|Mandiant|CrowdStrike|Kaspersky|ESET|Unit 42|Sophos|Check Point|Trend Micro|Symantec|Recorded Future|Shadowserver|Huntress|Cisco Talos|Amazon|AWS|Microsoft|Google|Meta|Apple|InfraTrust)$/i;
const THEM = /\b(hackers?|attackers?|criminals?|gangs?|researchers?|experts?|officials?|lawmakers?|victims?|customers|users|clients|people|patients|employees|firms|companies|agencies|banks|hospitals|schools|organi[sz]ations|governments|states|sites|systems|servers|accounts|records|passwords|spies|teenagers?|ransomware|malware|botnet|spyware|phishing|campaign|exploit|attacks?|breach(es)?|hacks?|vendor|supplier)\b/i;
const GLUE = /^(of|and|&|de|du|des|der|den|van|von|la|le|el|al|the|for|y|e|do|da)$/;
const KIND = "giant|firm|company|maker|manufacturer|provider|operator|platform|retailer|insurer|airline|chain|vendor|startup|start-up|developer|carrier|broker|agency|exchange|lender|telco|telecom|unicorn|conglomerate|marketplace|supplier|publisher|service|subsidiary|brand|group|contractor|specialist|distributor|wholesaler|carmaker|automaker|drugmaker|chipmaker|supermarket|utility|university|hospital|bank|city|county|school|charity|hotel|casino|museum|airport|port|ministry|department|council|government|healthcare|health|insurance|pharma|pharmaceutical|retail|tech|technology|software|hardware|cloud|crypto|cryptocurrency|bitcoin|energy|oil|gas|water|power|electric|food|fashion|luxury|sports?|gaming|game|games|media|news|music|video|social|network|networking|internet|mobile|phone|payment|payments|fintech|financial|finance|banking|security|cybersecurity|cyber|data|identity|password|manager|education|edtech|travel|shipping|logistics|transport|rail|auto|automotive|car|steel|chemical|aerospace|defen[cs]e|medical|dental|biotech|lab|laboratory|online|web|hosting|email|app|store|stores|shop|shopping|restaurant|coffee|fast|beer|drinks|beverage|clothing|sportswear|jewelry|jewellery|toy|furniture|real|estate|property|construction|engineering|consulting|staffing|hr|payroll|legal|law|accounting|systems|major|big|top|leading|global|international|national|state|federal|local|public|private|largest|biggest|popular|online|new|massive|third-party|former|parent|sovereign|wealth|pension|fund|investment|asset|management|trade|union|church|police|court|election|tax|customs|immigration|border|passport|site|website|sites|portal|producer|builder|owner|developer|studio|label|broadcaster|newspaper|clinic|cent(?:er|re)|testing|groceries|supermarkets?|airports?|european?|eu|asian|african|covid-19|unit|arm|leader|pioneer|club|league|team|federation|association|institute|library|body|authority|regulator|watchdog|district|province|town|village|region|jeweller|jeweler|shipper|telecoms|isp|host|registrar|wallet|protocol|processor|aggregator|nonprofit|ngo|foundation|space|aviation|ai|user|customer|nuclear|research|science|spy|weather|student|students|county|parliament|treasury|space|provider";
const COMMON = new RegExp(`^(${KIND})$`, "i");
const LEAD = new RegExp(`^(giant|firm|company|maker|manufacturer|provider|operator|platform|retailer|insurer|airline|chain|vendor|startup|developer|carrier|broker|exchange|lender|telco|telecom|unicorn|conglomerate|marketplace|supplier|publisher|subsidiary|contractor|specialist|distributor|carmaker|automaker|drugmaker|chipmaker|producer|isp)$`, "i");

// Country names and the words for what comes from there. Only used right in front of a name, or at the end of one.
const PLACES = "US:US|U.S.|USA|American|America;GB:UK|U.K.|British|Britain|English|Scottish|Welsh;SG:Singapore|Singaporean;AU:Australian|Australia|Aussie;NZ:New Zealand|Kiwi|NZ;CA:Canadian|Canada;IE:Irish|Ireland;FR:French|France;DE:German|Germany;NL:Dutch|Netherlands;BE:Belgian|Belgium;LU:Luxembourg;CH:Swiss|Switzerland;AT:Austrian|Austria;IT:Italian|Italy;ES:Spanish|Spain;PT:Portuguese|Portugal;SE:Swedish|Sweden;NO:Norwegian|Norway;DK:Danish|Denmark;FI:Finnish|Finland;IS:Icelandic|Iceland;PL:Polish|Poland;CZ:Czech|Czechia;SK:Slovak|Slovakia;HU:Hungarian|Hungary;RO:Romanian|Romania;BG:Bulgarian|Bulgaria;GR:Greek|Greece;HR:Croatian|Croatia;RS:Serbian|Serbia;SI:Slovenian|Slovenia;UA:Ukrainian|Ukraine;RU:Russian|Russia;EE:Estonian|Estonia;LV:Latvian|Latvia;LT:Lithuanian|Lithuania;TR:Turkish|Turkey;IL:Israeli|Israel;AE:Emirati|UAE|Dubai;SA:Saudi;QA:Qatari|Qatar;KW:Kuwaiti|Kuwait;IR:Iranian|Iran;IN:Indian|India;PK:Pakistani|Pakistan;BD:Bangladeshi|Bangladesh;LK:Sri Lankan|Sri Lanka;NP:Nepali|Nepal;JP:Japanese|Japan;KR:South Korean|South Korea|Korean|Korea;CN:Chinese|China;HK:Hong Kong;TW:Taiwanese|Taiwan;MY:Malaysian|Malaysia;ID:Indonesian|Indonesia;TH:Thai|Thailand;VN:Vietnamese|Vietnam;PH:Philippine|Filipino|Philippines;KH:Cambodian|Cambodia;ZA:South African|South Africa;NG:Nigerian|Nigeria;KE:Kenyan|Kenya;EG:Egyptian|Egypt;MA:Moroccan|Morocco;GH:Ghanaian|Ghana;BR:Brazilian|Brazil;MX:Mexican|Mexico;AR:Argentine|Argentinian|Argentina;CL:Chilean|Chile;CO:Colombian|Colombia;PE:Peruvian|Peru"
  .split(";").flatMap((p) => { const [code, words] = p.split(":"); return words.split("|").map((w) => [w, code]); }).sort((a, b) => b[0].length - a[0].length);
const PLACE = new Map(PLACES.map(([w, c]) => [w.toLowerCase(), c]));
const placeRe = new RegExp(`(?<![\\w-])(${PLACES.map(([w]) => w.replaceAll(".", "\\.")).join("|")})(?![\\w-])`, "g");
const placeWord = (w) => PLACE.has(w.toLowerCase()) || /^(South|North|New|Hong|Kong|Sri|Saudi|European|Asian|African|Western|Zealand|Korea|Africa|Lanka|Arabia)$/i.test(w);

const named = (w) => /^["“'‘(]?[\p{Lu}\d]/u.test(w) || /^[a-z]+[A-Z]/.test(w) || /^[a-z0-9-]+\.[a-z]{2,}$/.test(w);
/** A headline in Title Case capitalises everything, so capitals say nothing about names there. */
const titleCase = (h) => { const w = h.split(" ").slice(1).filter((x) => /^[a-z]{4,}/i.test(x)); return w.length > 2 && w.filter((x) => /^[A-Z]/.test(x)).length / w.length > 0.75; };

/** The organisation's name out of the words in front of the verb, and the country they point to. */
function who(words, title) {
  let w = words.replace(/,? (?:(?:is|becomes) )?(?:the )?latest( [\w-]+){0,4}?( to be)?$/i, "").replace(/^(breaking|exclusive|update|just in|watch)\s*[:|-]\s*/i, "").split(" ").filter(Boolean);
  if (!w.length || w.length > 12 || /[,;:?!"“”|]|\s[-–—]\s/.test(w.join(" "))) return null;
  const land = /^(\S+(?: \S+)?)'s /.exec(w.join(" ")), home = land && PLACE.get(land[1].toLowerCase()); // "Australia's Department of Home Affairs"
  if (home) w = w.slice(land[1].split(" ").length);
  let start = 0;
  if (title) { for (let i = 0; i < w.length - 1; i++) if (LEAD.test(w[i])) start = i + 1; }
  else {
    start = w.length;
    while (start > 0 && (named(w[start - 1]) || (GLUE.test(w[start - 1]) && start < w.length && start > 1 && named(w[start - 2])))) start--;
    for (let i = start; i < w.length - 1; i++) if (LEAD.test(w[i])) start = i + 1; // "Aussie ISP iiNet"
  }
  const front = w.slice(0, start).join(" "), by = w[start - 1];
  if (!title && by && !COMMON.test(by) && !placeWord(by)) return null; // "Tech provider for NHS England" isn't about NHS England
  w = w.slice(start);
  while (w.length > 1 && /^(the|a|an)$/i.test(w[0])) w = w.slice(1);
  const name = w.join(" ");
  if (!w.length || w.length > 6 || name.length < 2 || /[()\[\]/]/.test(name) || THEM.test(name) || !/\p{L}/u.test(name)) return null;
  if (w.some((x) => /^(after|as|how|why|what|with|in|on|by|to|from|over|via|against|amid|when|who|is|are|was|were|has|have|says?|than|more|its|this|that|dozens|hundreds|thousands|millions|multiple|several|many|january|february|march|april|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|christmas|confirms|discloses|admits|reveals|warns|claims|launches|reports)$/i.test(x))) return null;
  if (w.every((x) => COMMON.test(x) || placeWord(x) || GLUE.test(x))) return null; // "Singapore healthcare", "US Government"
  const near = [...front.matchAll(placeRe)], last = near.at(-1)?.[1];
  const tail = PLACES.find(([p]) => name.toLowerCase().endsWith(" " + p.toLowerCase()) || name.toLowerCase().startsWith(p.toLowerCase() + " "));
  return { org: name, country: home || (tail && tail[1]) || (last && PLACE.get(last.toLowerCase())) || "ZZ" };
}

const PLAIN_GAP = /^(its?|an?|the|new|another|second|third|fourth|recent|major|massive|large|big|customer|employee|user|patient|personal|third-party|internal|network|suspected|cyber|data|security)$/i;
const capitals = (s) => s.split(" ").some((x) => /^[A-Z]/.test(x) && !/^(AI|AI-\w+|IT|API|VPN|SMS|AWS|January|February|March|April|May|June|July|August|September|October|November|December)$/.test(x));

// To publish by itself, a headline has to be plain to its last word. Words are listed that may follow the attack, not the
// ones that may not: "confirms data breach affecting 2 million" says what happened, but "confirms data breach claims are
// false", "... scam emails" or "... response tool" turns it around, and nobody can list every way to do that.
const EFFECT = String.raw`(?:affect|impact|expos|compromis|disrupt|hit|leak)(?:s|ed|ing|es|ting)?`;
const GOES_ON = new RegExp(String.raw`^\s*(?:$|[,:;]?\s*(?:(?:is|has|that|which|that has|which has) )?${EFFECT}\b|[,;]?\s*(?:after|following|as|and|&|by|in (?:the |a |an )?(?:cyber|hack|ransom|data|security|breach|attack)|of (?=\d))|, (?=\d))`, "i");
const HARMED = new RegExp(String.raw`^\s*,?\s*(?:(?:that|which) (?:has )?)?${EFFECT}\b`, "i"); // a warning can be about attacks in general, so it has to say whom this one touched
// Anywhere in the headline, these say that it may not have happened, or that it is about something else.
const DOUBT = /\b(no|not|never|none|without|false\w*|fake\w*|untrue|baseless|unfounded|rumou?rs?|scams?|fraudsters?|attempt(s|ed)?|tried|fail(s|ed)?|unsuccessful\w*|foil(s|ed)|thwart(s|ed)|block(s|ed)|prevent(s|ed)|avert(s|ed)|stopp?(s|ed)|repel(s|led)|plans?|planning|strateg(y|ies)|tools?|readiness|preparedness|response|training|awareness|test(s|ed|ing)?|risks?|warnings?)\b|n't\b/i;
// "Heathrow confirms security incident after man climbs fence": without one of these it may not be about computers.
const DIGITAL = /\b(cyber\S*|data|hack\w*|ransom\w*|malware|info|information|records|accounts?|users?|customers?|passwords?|networks?|online|IT|AI)\b/i;

const spot = (h) => new RegExp(` in (${PLACES.map(([w]) => w.replaceAll(".", "\\.")).join("|")})(?=$|[,;:]| after| as)`).exec(h)?.[1]; // "... cyber incident in Australia"
/** Reads the headline, then fills in a country that stands at the end of it. */
export function readHeadline(raw, now = Date.now()) {
  let r = read(raw, now);
  if ((r.sure || r.plain) && (DOUBT.test(raw.replace(r.org, " ").replaceAll("’", "'")) || !DIGITAL.test(raw))) r = { org: r.org, country: r.country, status: "reported", sure: false };
  const at = r.country === "ZZ" && spot(text(raw, 300));
  return at ? { ...r, country: PLACE.get(at.toLowerCase()) } : r;
}

/**
 * { org, country, status, sure } or { skip: reason }. `sure` means that the headline is plain enough to publish
 * from: the organisation itself says it was attacked. Everything else with a name in it is for a person to look at.
 */
function read(raw, now) {
  const h = text(raw, 300).replace(/\s+[|–—-]\s+(BBC( News)?|CNN|CNA|The Straits Times|TechCrunch|SecurityWeek|The Record.*|ABC News.*|[A-Z][\w ]{2,20}|BleepingComputer|Security ?Affairs|Reuters|AP News|The Guardian)$/i, "").replace(/[’]/g, "'");
  if (NEVER.test(h)) return { skip: "not a new attack" };
  const year = new Date(now).getUTCFullYear();
  if ((h.match(/\b(19|20)\d\d\b/g) || []).some((y) => +y < year)) return { skip: "about an older attack" };
  const title = titleCase(h);
  for (const [n, rule] of OWN.entries()) {
    const m = rule.exec(h); if (!m) continue;
    const it = who(m[1], title); if (!it) return { skip: "no clear name" };
    const [, , gap, rest] = m;
    if (/^\s+(at|on|against|targeting)\b/i.test(rest) || /^\s+(of|in|involving)\s+(?!the\b)\p{Lu}/u.test(title ? "" : rest)) return { ...it, status: "reported", sure: false };
    const sure = !UNSURE.test(m[1] + " " + gap) && !(n > 0 && UNSURE.test(h)) && !TELLS.test(it.org) && (title || !capitals(gap)) && (!title || gap.split(" ").every((x) => !x || PLAIN_GAP.test(x))) && !/\bold\b/i.test(gap)
      && !/s$/i.test(h.slice(0, h.length - rest.length)) && (n === 1 ? HARMED : GOES_ON).test(rest); // several attacks are a trend, not one to list
    return { ...it, status: sure ? "confirmed" : "reported", sure };
  }
  const said = SAID.exec(h);
  if (said) {
    const it = who(said[1], title); if (!it) return { skip: "no clear name" };
    const sure = !UNSURE.test(h) && !TELLS.test(it.org) && GOES_ON.test(said[2]) && !/^\s+by\b/i.test(said[2]) && /\b(breach|hack\w*|cyber\S*|attack\w*|ransomware|stolen|intrusion)\b/i.test(h);
    return { ...it, status: sure ? "confirmed" : "reported", sure };
  }
  for (const [rule, at] of [[HIT, 1], [THEIRS, 1], [WITHIN, 1], [AT, 1], [NOUN, 1], [AFTER, 1]]) {
    const m = rule.exec(h); if (!m) continue;
    const it = who(rule === NOUN || rule === THEIRS || rule === AFTER ? m[at].replace(/'s$/, "") : m[at], title); // "Sainsbury's hit by" keeps its ending
    return it ? { ...it, status: "reported", sure: false, ...(UNSURE.test(h) ? { claim: true } : rule !== AFTER && !(rule === AT && new RegExp(`^(?:${RESULT})\\b`, "i").test(m[2])) && (rule === HIT || !title) ? { plain: true } : {}) } : { skip: "no clear name" };
  }
  return { skip: "no attack named" };
}
