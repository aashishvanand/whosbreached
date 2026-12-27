import { readFeed } from "../../src/feed.js";
import { testFeed } from "./env.js";
export const NOW = Date.parse("2026-12-28T00:00:00Z");
export const save = async (env, records) => { const feed = testFeed(records); return { feed, ...(await readFeed(env, { fetcher: feed.fetcher, now: NOW })) }; };
