# Running Who's Breached

For whoever looks after the site, or wants a copy of their own. What the site is and where its data comes from is in the [README](../README.md).

## Run it on a computer

You need Node 22.13 or newer.

    npm ci
    echo 'REVIEWER_KEY=at-least-24-random-characters' > .dev.vars
    npm run dev                                            # starts the site
    curl http://localhost:8787/cdn-cgi/handler/scheduled   # runs the update once
    npm test

`npm run review -- --local` reviews in the test database. For Turnstile, add Cloudflare's published test keys to `.dev.vars`: `TURNSTILE_SITEKEY=1x00000000000000000000AA` and `TURNSTILE_SECRET=1x0000000000000000000000000000000AA`. Real keys never go in this repository.

## Review reports

Reviewing happens on your own computer, with your Cloudflare login. The public site has no review page and no address that can change an entry.

    npx wrangler login                    # once
    npm run review                        # go through what waits: publish, correct, reject or skip
    npm run review add                    # add an attack by hand
    npm run review correct "Example"      # correct an entry; no source changes it back
    npm run review take-down "Example"    # take an entry down for good
    npm run review outlets                # the trusted outlets; also: outlets add, pause, resume, remove

These work on the live database. What you decide shows on the site after its next update, within 15 minutes or so. `npm run review -- --help` lists the options that fill in `add` without questions.

## Put it online

Work happens on `dev`, the default branch. `prod` is what's live: a merge into it runs the tests and then releases the site, through Cloudflare's own Git connection (Workers Builds). `dev` releases nothing.

**To release:** open a pull request from `dev` to `prod` and merge it with a merge commit. The rules on `prod` ask for an approving review and for the `guard` check, which only lets `dev` in. If a test fails, nothing is released and the site stays as it was.

**To connect Cloudflare,** once:

1. In Cloudflare, open Workers & Pages, the Worker `whosbreached`, Settings, Builds, and choose Connect. Pick this repository.
2. Set the production branch to `prod`, the build command to `npm test` and the deploy command to `npx wrangler deploy`. Turn builds for other branches (preview builds) off.
3. Under Settings, Variables and Secrets, the Worker needs three secrets, each as the type Secret (a deploy wipes plain Text ones): `REVIEWER_KEY` (24 random characters or more; it only salts the daily count of reports, and opens nothing), `TURNSTILE_SITEKEY` and `TURNSTILE_SECRET`.

`package-lock.json` names the exact version of every package, so each release installs the same ones. Cloudflare and the checks both read it. After a change to `package.json`, run `npm install` and commit both files.

**To get the emails,** once, in the Cloudflare dashboard. Until then they are off and everything else works:

1. Open Compute, Email Service, Email Sending, choose Onboard Domain, pick `whosbreached.com` and confirm. This adds a few DNS records for sending.
2. Under Compute, Email Service, Email Routing, Destination Addresses, add the address that should get them, and press the button in the mail that Cloudflare sends there. Emails to a confirmed address are free.
3. Add that address to the Worker as the Secret `ALERT_TO`. It belongs there and not in this repository, which is public.

They come from `alerts@whosbreached.com`, one at most for each update. A list counts as down after two hours (Incident Details) or twelve (Have I Been Pwned, which is read every six), and a news outlet after a day. One that you pause or remove is dropped without a word. If an email can't be sent, `npm run review` says why.

The KV store and the database already exist, and `wrangler.jsonc` holds their ids. A deploy connects the domains named there and starts the schedule, and the Worker makes its own tables the first time it runs. The first update comes within 15 minutes or so, and the first fill takes several hours, because each run asks the feed for a few entries at a time.

**In another account,** first run `npx wrangler kv namespace create whosbreached-data` and `npx wrangler d1 create whosbreached`, put the two new ids in `wrangler.jsonc`, and change `routes` and `public/site.js` to your own domain. Then run `npx wrangler deploy` once, so that there is a Worker to connect.
