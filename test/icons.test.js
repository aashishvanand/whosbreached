import test from "node:test";
import assert from "node:assert/strict";
import { ICONS, SECTORS, kindOf } from "../public/icons.js";
import { readFeed } from "../src/feed.js";
import { publish } from "../src/entries.js";
import { testEnv, testFeed, record } from "./help/env.js";
import { NOW } from "./help/feed.js";

test("an entry without a logo gets an icon for the kind of organisation its name tells", () => {
  const kinds = {
    "University Hospital Basel": "health", "California Blood Bank": "health", "Pharmacie des Congrès": "health", "Waterbury Public Schools": "education",
    "Université de Bourgogne": "education", "Maybank Singapore": "office", "Bank of Cyprus": "finance", "J&T Banka": "finance", "City of Berlin": "government",
    "Ejército Argentino": "government", "Ville de Lausanne": "government", "Port of Rotterdam Authority": "transport", "Korea Electric Power Corporation": "energy",
    "Pizza Pizza": "food", "C&M Software": "tech", "Endowus": "office", "": "office",
  };
  for (const [org, kind] of Object.entries(kinds)) assert.equal(kindOf(org), kind, org);
  for (const kind of new Set(Object.values(kinds))) assert.ok(ICONS[kind], kind);
});
test("the feed's sector comes before the name, and one that says nothing leaves it to the name", () => {
  for (const kind of Object.values(SECTORS)) assert.ok(ICONS[kind], kind);
  assert.equal(kindOf("Endowus", "finance"), "finance"); assert.equal(kindOf("Bank of Cyprus", "unknown"), "finance"); assert.equal(kindOf("Endowus", "constructor"), "office");
});
test("the sector reaches the published entry, also one that was here before, and isn't a change to it", async () => {
  const env = testEnv(), r = record({ victim: { name: "Endowus", countries: ["SG"], sectors: ["unknown", "finance"] } }), { fetcher } = testFeed([r]);
  const shown = async () => { await publish(env); return JSON.parse(env.DATA.kv.get([...env.DATA.kv.keys()].find((k) => k.startsWith("month:"))).value)[0]; };
  await readFeed(env, { fetcher, now: NOW }); const first = await shown(); assert.equal(first.sector, "finance");
  await env.DB.prepare("DELETE FROM sectors").run(); await env.DB.prepare("UPDATE feeds SET cursor = '3 done' WHERE name = 'incident-details-again'").run();
  assert.equal((await env.DB.prepare("SELECT count(*) AS n FROM dirty").first()).n, 0);
  await readFeed(env, { fetcher, now: NOW }); assert.equal((await env.DB.prepare("SELECT count(*) AS n FROM dirty").first()).n, 1);
  assert.deepEqual(await shown(), first);
  await readFeed(env, { fetcher, now: NOW }); assert.equal((await env.DB.prepare("SELECT count(*) AS n FROM dirty").first()).n, 0);
});
