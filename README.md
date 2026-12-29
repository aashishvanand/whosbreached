# Who's Breached

A public calendar of cyber attacks on companies and public bodies: the logo, the country, the cause (AI, a named hacking group, or not known yet), how certain it is, and links to the news. New attacks come in by themselves, and the history goes back to 2011. Anyone can report a missing one.

Live at [whosbreached.com](https://whosbreached.com). [How it works](docs/architecture.md) has the diagrams, and what happens to a report. [Running it](docs/running.md) is for whoever looks after the site: trying it on a computer, reviewing reports and putting it online.

## What it does

- **Calendar** by month, with filters for country, cause and hacking group.
- **A page for each country and month**, such as `/sg` for Singapore and `/2016-05`, written by the server so that search engines and link previews can read it.
- **A picture for shared links.** A link to a country shows its name, how many attacks were reported in the last 90 days and the latest confirmed ones. Other pages show the site's own picture.
- **Opens on the visitor's own country** when that country has something from the last 90 days. `/all` shows every country. Cloudflare says which country the connection comes from; the site doesn't store it. Search engines and programs aren't sent on.
- **Updates itself** every 15 minutes from two open lists, Incident Details and Have I Been Pwned, and from the headlines of trusted news outlets. Nobody has to press anything.
- **A calendar link** to subscribe to, for everything (`/calendar.ics`), one country (`/sg.ics`) or one cause (`?cause=ai`). Never more than three entries a day, no alerts, and nothing that marks people as busy.
- **Reports of missing attacks** from anyone, behind Cloudflare Turnstile. They show only after a reviewer has read the article.
- **Reports of mistakes.** Every entry has a link for readers, and for the organisation itself, to say what is wrong with it. A reviewer corrects the entry, takes it down or leaves it.
- **Emails to the owner** when a report arrives, or when a source stops and when it works again.
- **For AI agents and programs:** `/llms.txt`, a read-only JSON API (`/api/v1/attacks`, described in `/openapi.json`), Markdown pages (`/sg.md`) and an MCP server at `/mcp`.

## Where the data comes from

Every entry links to what it is based on (news, the organisation's own notice, a public register, or the page at Have I Been Pwned), so anyone can check it. These are all the places the site reads:

| Source | What is taken | How often | Address it reads | Code |
| --- | --- | --- | --- | --- |
| [Incident Details](https://www.incidentdetails.com) | Attacks first reported since 1 January 2025: organisation, country, days, cause, summary, news links | Every 15 minutes | `https://www.incidentdetails.com/api/v1`: `/changes`, then `/incidents/<id>`. For an organisation's home country, the project's files on GitHub (`FEED_FILES` in `wrangler.jsonc`) | `src/feed.js` |
| [Have I Been Pwned](https://haveibeenpwned.com) | Verified data breaches since 2013: organisation, days, description, links, logo. Never an email address | Every 6 hours | `https://haveibeenpwned.com/api/v3/breaches` | `src/hibp.js` |
| Breach registers of the [US health department](https://ocrportal.hhs.gov/ocr/breach/breach_report.jsf), [Washington State](https://www.atg.wa.gov/data-breach-notifications) and [Hawaii](https://cca.hawaii.gov/ocp/notices/security-breach/) | Attacks on 100,000 people or more since 2011: organisation, days, number of people, link | Once, on 29 December 2026 | None while it runs: [`data/notices.json`](data/notices.json), made by hand with `scripts/notices.mjs` | `src/notices.js` |
| Five security news outlets, one of them paused | Headline, day and link. The feed's own short description is read to check the headline and to spot a mention of AI, but not kept | Every 15 minutes | The `feed` addresses in [`data/outlets.json`](data/outlets.json) | `src/news.js` |
| [GDELT](https://www.gdeltproject.org), for the other 138 outlets on the starting list | Headline, day and link | Every 15 minutes | `https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/`: `lastupdate.txt`, then the `.gkg.csv.zip` files | `src/news.js` |
| People | 30 first entries, checked by hand, and readers' reports, published only after a reviewer has read the article | When there is one | [`data/incidents.json`](data/incidents.json) and the form on the site | `src/entries.js`, `scripts/` |
| [Wikidata](https://www.wikidata.org) and [Wikimedia Commons](https://commons.wikimedia.org) | Logos only, no facts about an attack | Every 15 minutes, for entries without a logo | `https://query.wikidata.org/sparql` and `https://commons.wikimedia.org/w/api.php` | `src/logo.js` |

A reviewer can add, pause or remove an outlet on the live site, so its list can differ from the file. Leak sites are never read, and the automatic sources can't add a link to the known ones (`NEVER` in `src/feed.js`).

**To check one entry:**

1. Open it on the site and follow its news links.
2. If it comes from Incident Details or Have I Been Pwned, its credit line links to the original record. In the [JSON API](https://whosbreached.com/api/v1/attacks) the same link is in `credit`, and the news links are in `news`. An entry from a US register links to that register; the health department has no page for each notice, so look the name up there.
3. Compare the two with the [rules below](#rules-it-follows), which say what is left out, how certainty is decided and which source wins.

## How it's built

One Cloudflare Worker with static files. No framework, no build step, and nothing but Wrangler to install.

| Part | Where |
| --- | --- |
| Pages and the checks the browser shares with the server | `public/` |
| Routes, reports, the schedule | `src/index.js` |
| Reading Incident Details | `src/feed.js`, `src/ai.js` |
| Reading Have I Been Pwned | `src/hibp.js` |
| Large attacks from US public registers, put in once | `src/notices.js`, `data/notices.json`, `scripts/notices.mjs` |
| The review command | `scripts/` |
| Emails to the owner | `src/alert.js` |
| Trusted news outlets, and reading their headlines | `src/news.js`, `src/headline.js`, `data/outlets.json` |
| Database tables, made by the Worker itself on its first run | `src/schema.js` |
| Entries, and publishing them to KV | `src/entries.js` |
| Logos | `src/logo.js` |
| Calendar link | `src/ics.js` |
| Country pages, Markdown, `llms.txt`, OpenAPI | `src/pages.js` |
| Pictures for shared links to a country | `src/card.js`, `data/letters.json`, `scripts/letters.py` |
| JSON API filters and the MCP server | `src/read.js`, `src/mcp.js` |
| First 30 entries, checked by hand against the linked articles | `data/incidents.json` |

**KV** holds what visitors read: one list a month, an index and the logos. **D1** holds what the site works with: entries, reports, the place in the feed, and take-downs. KV alone wouldn't do for that second part, because it can take a minute to agree with itself and can't check and write in one step.

## Rules it follows

- **Country.** An entry stands under the country where the organisation is at home. The feed names the countries that an attack touched, so when there are several, the organisation's own page in the feed's public files decides. If that has none, the first one counts, and of more than five, none.
- **Date.** An entry sits on the day the attack was first reported, and also gives the day of the attack when that is known.
- **What publishes itself.** Only attacks that the organisation, an authority or credible news has reported, with a link that isn't a leak site. An attack that only the attacker talks about never does. Neither do accidents, insiders, or victims without a name.
- **Trusted news outlets.** `npm run review outlets` adds, pauses or removes one. `data/outlets.json` fills it: each `batch` there goes in once, so to add outlets to a running site, give them the next batch number. The site uses an outlet's headline, day and link, never its article text. An outlet without a feed we may use is read from [GDELT](https://www.gdeltproject.org)'s public index, which doesn't hold every outlet.
- **What a headline may do.** Plain rules read it, not an AI model. It publishes an entry when it says that a named organisation confirmed or disclosed an attack, or when two outlets name the same one. It has to be plain to its last word: "confirms data breach affecting 2 million" publishes, but "confirms data breach claims are false", "warns of data breach scam" or a "security incident" with nothing about computers waits for a reviewer. So does any other less clear headline, or one about what followed an attack. If the attack is listed already, the headline only adds its link. When the feed's fuller record arrives, it takes the entry over. If an organisation was attacked more than once, the link goes to the attack nearest in time. At most 12 new entries a run come from headlines.
- **Have I Been Pwned.** Its list is read every six hours, and only the list of companies: no email address is ever looked up. An entry sits on the day it was listed there, and shows the day of the attack too. Left out: anything it hasn't verified, collections of mixed data, forums for criminals, and data that was only left open or gathered from public pages. Of the links in its text, an entry shows the organisation's own notice and news, not a site's front page and not places where stolen data is searched or traded. The list gives no country, so an entry has one only when the web address or the description names it.
- **US registers.** `data/notices.json` holds attacks on 100,000 people or more from the breach registers of the US health department (HHS), Washington State and Hawaii, taken on 29 December 2026. Those three name a cause, and only hacking or a cyberattack counts. The numbers from the two states count only their own people. The lists of California, Delaware, Texas, Idaho and Wisconsin give no cause, so they add nothing. Lists that refuse programs aren't read. The file goes in once; `scripts/notices.mjs` makes a new one, and `BATCH` in `src/notices.js` lets it in. The feed's record of the same attack takes such an entry over.
- **Certainty.** Confirmed, data verified by Have I Been Pwned, reported but not confirmed, claimed by the attacker only, or disputed.
- **Text that fits the label.** The feed often opens with the group's claim and says sentences later what the organisation said. When shortening would leave only the claim under "confirmed" or "disputed", the entry shows the feed's headline and the organisation's or authority's own words instead.
- **Cause.** AI shows as "reported" when a source says it was used or suspected in the attack, and as "used" only after a reviewer has seen that the organisation or an authority confirmed it. A group is "claimed by" until an authority or security firm names it.
- **Corrections.** A change or withdrawal in the feed carries through to the site, the API and the calendar link. What a reviewer wrote, corrected or took down always wins over the feed.
- **When these rules change.** The feed only sends what changed there. To bring a new rule to entries that are already here, raise `RULES` in `src/feed.js`: the updates then look every one of them up once more, with the requests they have to spare. The newest go first, about 95 in each update, and nothing is removed.
- **Disputes.** Anyone can report a mistake in an entry, and nothing they send shows on the site. They can leave an email address if they want to be asked about it. Only the reviewer sees it, and it is deleted with the report when that is settled.
- **When the feed breaks** (no answer, a new shape, a new licence, a mass withdrawal), the calendar stays as it was and the next run tries again. `npm run review` says what went wrong, and visitors see when the last good check was.
- **The same attack twice.** Same organisation and country within 45 days is one attack when one of the two was added by hand. The feed merges its own repeats.
- **Addresses from strangers.** https only, on a named public host, tracking codes removed. Internal names, IP addresses, ports and sign-in details are refused.
- **Logos.** One that Wikimedia or Have I Been Pwned hosts loads straight from there, so those two sites see that a visitor's browser asked for it. One from any other site is copied once and served from here: PNG, JPEG, WebP and GIF by their real bytes, 200 KB at most. Any Wikipedia or Wikimedia link works and becomes a PNG. Entries from the feed get a logo from Wikidata when exactly one organisation fits the name and country, and only files marked as public domain. Otherwise they show an icon for the kind of organisation, such as a bank or a hospital, told by the feed's sector or by the name (`public/icons.js`).
- **Text.** Always placed as text, never as markup, behind a strict content security policy. The API and agent tools return it as data fields.
- **Limits.** 10 reports a day per sender, of missing attacks and of mistakes each (a whole IPv6 /64 network counts as one, and the /48 around it may send 30), counted by a salted daily hash with no IP address stored, 10 tries a minute at the forms, and 60 API requests a minute.

## Data and credits

Most entries come from [Incident Details](https://www.incidentdetails.com) by CE Cyber Experts, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The text is shortened, and every entry links to its record. If you run a copy of this site, keep that credit.

The history, and newer large data breaches, come from [Have I Been Pwned](https://haveibeenpwned.com) by Troy Hunt, also under CC BY 4.0 and also shortened. Each of those entries links to its page there.

Large US attacks, most of them from before 2025, come from the public registers of the [US health department](https://ocrportal.hhs.gov/ocr/breach/breach_report.jsf), [Washington State](https://www.atg.wa.gov/data-breach-notifications) and [Hawaii](https://cca.hawaii.gov/ocp/notices/security-breach/). Only facts are taken, in our own words, and each entry links to its register.

Some headlines are found through [the GDELT Project](https://www.gdeltproject.org), which asks for this credit. Check an outlet's terms before you add its feed: the BBC, for one, asks for permission first. TechCrunch allows its feed with credit and a link. The Record, SecurityWeek and Security Affairs offer theirs openly and publish no terms for it that we could find. BleepingComputer starts paused, because its terms haven't been read yet.

The letters in the pictures for shared links are drawn from the fonts [Outfit](https://github.com/google/fonts/tree/main/ofl/outfit) and [Inter](https://github.com/google/fonts/tree/main/ofl/inter), both under the SIL Open Font License.

Seven logo shapes come from [Simple Icons](https://simpleicons.org) (CC0, licence in `data/simple-icons-LICENSE.md`). Company names and logos belong to their owners.

## Licence

The code is under the [MIT licence](LICENSE). The attack data isn't: it stays under CC BY 4.0 from the sources above, and company names and logos belong to their owners.
