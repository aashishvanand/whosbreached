# How Who's Breached works

One Cloudflare Worker answers every request and also runs the updates. It has no framework and no server of its own to look after.

```mermaid
flowchart LR
  subgraph Sources
    ID[Incident Details<br>open feed]
    HI[Have I Been Pwned<br>list of breaches]
    RSS[News outlets<br>with their own feed]
    GD[GDELT<br>index of headlines]
    WM[Wikidata and<br>Wikimedia Commons]
  end
  subgraph Worker[Cloudflare Worker]
    UP[Update<br>every 15 minutes]
    WEB[Pages and API]
  end
  REV[Review command<br>on the owner's computer]
  D1[(D1<br>the main record)]
  KV[(KV<br>copy for visitors)]
  IMG[(Images or KV<br>logos)]
  ID --> UP
  HI --> UP
  RSS --> UP
  GD --> UP
  WM --> UP
  UP --> D1
  UP --> KV
  UP --> IMG
  KV --> WEB
  D1 --> WEB
  IMG --> WEB
  WM -- pictures --> V
  HI -- pictures --> V
  WEB --> V[Visitors, calendar apps,<br>programs, AI agents]
  V -- report a missing attack<br>or a mistake --> T{Turnstile} --> D1
  UP -- email: new report,<br>source down --> OWN[The owner]
  D1 --> REV
  REV -- publish --> D1
```

## The update

It runs every 15 minutes. Each step stands alone, so one that fails doesn't stop the next.

1. **Feed** (`src/feed.js`). Reads what changed at Incident Details since the last run, 200 records at a time. Records that only the attacker talks about are passed over from the list alone. So are, once looked up, those that rest only on a gang's leak site and notices in a public register that name no attack. `FEED_FROM` is the first day taken from it. The others are looked up one by one, checked, and added, changed or withdrawn. `FEED_REQUESTS` caps the requests in one run, and the next run goes on from the same place. An attack on several countries costs one more request, for the organisation's home country, unless the feed says that one branch was hit, such as a university's Singapore campus. When the reading rules change, requests to spare go to looking up older entries once more, newest first.
2. **Have I Been Pwned** (`src/hibp.js`). Every six hours, compares its whole list with the database and writes the differences. The first time, that brings in the history since 2013. An attack that is listed already gets the link and the logo, not a second entry. A list that is far shorter than usual, or that drops more than ten entries at once, is not believed.
3. **US registers** (`src/notices.js`). Once, puts in the large attacks from `data/notices.json`. An attack that is listed already gets the register's link, not a second entry.
4. **News** (`src/news.js`, `src/headline.js`). Reads new headlines from the trusted outlets. Plain rules, not an AI model, decide what each one says.
5. **Publish** (`src/entries.js`). Writes every month that changed from D1 to KV.
6. **Alert** (`src/alert.js`). Emails the owner when a report has arrived since the last run, when a source has been down for hours, and when it works again. Each thing is told once. It is off until the secret `ALERT_TO` is set. It can't tell when the updates themselves stop: the site's footer does that, with the time of the last good check.
7. **Logos** (`src/logo.js`). Asks Wikidata's public API for organisations that have no logo yet, 40 a run, and links to the ones that Wikimedia Commons marks as public domain. If the name and country don't point to exactly one organisation, the entry shows an icon for its kind of organisation, because a wrong logo accuses the wrong company. A logo that a reader sent from some other site is copied here.

## What a headline can do

| The headline | What happens |
| --- | --- |
| The organisation itself confirms or discloses an attack, and nothing in the headline casts doubt on it | It is published as confirmed |
| Says that a named organisation was hit, and a second outlet says the same | It is published as not confirmed by the organisation |
| Says so, but only one outlet has it | It waits for a reviewer |
| Is about what followed ("X cyberattack prompts…") or is unclear | It waits for a reviewer |
| Is about an attack already listed | Its link is added to that entry |
| Is a claim, a court case, a fine, a product or old news | It is left out |

A headline that waits is dropped after three weeks. When Incident Details has a fuller record of the same attack, that record takes the entry over and keeps the news link.

## When someone reports a missing attack

```mermaid
sequenceDiagram
  actor R as Reader
  participant W as Worker
  participant T as Turnstile
  participant D as D1
  actor A as Reviewer
  participant K as KV
  R->>W: Form: organisation, country, day, article, logo, summary
  W->>W: Check every field and address
  W->>D: Count today's reports from this sender (10 at most)
  W->>T: Is this a real visitor?
  T-->>W: Yes
  W->>D: Keep the report in the queue
  W-->>R: Thank you
  Note over D: Nothing is public yet
  A->>D: npm run review, with the Cloudflare login
  D-->>A: Reports, each with possible repeats
  A->>A: Read the article, correct the entry, say how sure it is
  alt Publish
    A->>D: Add the entry, remove the report
    W->>D: Next update, within 15 minutes
    W->>K: Rewrite that month
  else Reject
    A->>D: Remove the report
  end
```

- The reader gets no message about the outcome. The form asks for no name or email address.
- The owner gets an email that a report has arrived, with the organisation's name and none of the reader's own words. The rest shows on running `npm run review`.
- No IP address is stored. The daily limit uses a salted hash that changes every day, and Cloudflare's log of each request is off (`invocation_logs` in `wrangler.jsonc`).
- Turnstile and a limit per minute come before the database, so a flood of reports doesn't use it up.
- The site itself can't publish, change or take down anything on request. That takes the owner's Cloudflare login, so there is no reviewer key to guess or steal.
- The queue holds 500 reports at most.
- A published entry reaches visitors with the next update, within 15 minutes, once the short-lived caches run out.
- An entry that a reviewer published or took down always wins over the sources.

## When someone reports a mistake

Every entry has the link "Report a mistake", at an address of its own (`/#fix/2026-12-05/the-id`), so an organisation can be sent straight to it. The form asks what is wrong, what is right, and, if they like, for a page that shows it, whether they work there, and an email address. It goes the same way as a report of a missing attack: the same checks, a daily limit and a queue of its own, and Turnstile.

- Nothing about it shows on the site, and the entry stays as it is until a reviewer decides.
- That somebody works there is only what they say. The reviewer sees it marked as unchecked.
- `npm run review` shows the entry beside the report. The reviewer corrects the entry, takes it down for good, or dismisses the report. Each of these deletes the report and any email address in it.
- A corrected entry counts as written by hand, so no source changes it back.

## Where things are kept

| Store | Holds | Why |
| --- | --- | --- |
| D1 | Entries, reports, outlets, take-downs, the place in each source | The main record. It can check and write in one step |
| KV | One list a month, an index, and copied logos or a note of where they are | Fast to read everywhere, but it can lag by a minute |
| Cloudflare Images | Logos, when the account has Images storage | Otherwise they go to KV |

If KV loses something, the next change to that month writes it again from D1.

## What visitors and programs can read

| Address | What it gives |
| --- | --- |
| `/` | Sends a person's browser to their country's page if it has entries from the last 90 days. Everyone else gets the whole calendar |
| `/all`, `/sg`, `/2016-05` | The calendar for everything, one country or one month |
| `/calendar.ics`, `/sg.ics` | A calendar to subscribe to |
| `/api/v1/attacks`, `/api/v1/countries` | JSON, described in `/openapi.json` |
| `/sg.md`, `/llms.txt` | Plain text for AI agents |
| `/mcp` | An MCP server |
| `/#fix/<day>/<id>` | The form to report a mistake in one entry |

## Trusted outlets

`data/outlets.json` lists them with their countries: 143 outlets in 97 countries. A reviewer can add, pause or remove one with `npm run review outlets`. Outlets without a feed we may use are read from GDELT, so a longer list costs no extra requests to them.

- An outlet is there because GDELT was seen to carry it. Many well-known papers are missing for that reason.
- Government-controlled outlets are mostly left out, because a plain headline can publish by itself.
- The rules read English only. A country without an outlet still gets entries from Incident Details, the international outlets and readers' reports.

To add outlets to a site that is already running, give them the next `batch` number. Each batch goes in once, so an outlet that a reviewer removed stays away.

## Releases

A branch goes to `dev` by pull request, and `dev` goes to `prod` the same way. A merge into `prod` makes Cloudflare run `npm test` and then `npx wrangler deploy`. If a test fails, the live site stays as it was.
