// A read-only MCP server at /mcp (Streamable HTTP, no sessions), so AI agents can look attacks up as a tool.
import { NAME } from "../public/site.js";
import { ABOUT, FILTERS, countries, readFilters, search } from "./read.js";

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"], LIMIT = 16_384;
const string = (description, more = {}) => ({ type: "string", description, ...more }), count = (description, minimum, maximum) => ({ type: "integer", description, minimum, maximum });
const safe = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const TOOLS = [
  { name: "search_attacks", title: "Search cyber attacks", description: `Searches cyber attacks listed on ${NAME}, newest first, with how certain each one is and links to the news. ${ABOUT.note}`, annotations: safe,
    inputSchema: { type: "object", additionalProperties: false, properties: { country: string(FILTERS.country), cause: string(FILTERS.cause, { enum: ["ai", "group"] }), group: string(FILTERS.group), certainty: string(FILTERS.certainty, { enum: Object.keys(ABOUT.certainty) }), q: string(FILTERS.q), from: string(FILTERS.from), to: string(FILTERS.to), limit: count(FILTERS.limit, 1, 100), offset: count(FILTERS.offset, 0, 1e6) } } },
  { name: "list_countries", title: "List countries", description: "Lists the countries that have attacks listed, with how many and the address of each country's page.", annotations: safe, inputSchema: { type: "object", additionalProperties: false, properties: {} } },
];
const HEAD = { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" };
const reply = (id, body, status = 200) => new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, ...body }), { status, headers: HEAD });
const fail = (id, code, message, status) => reply(id, { error: { code, message } }, status);

export async function mcp(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...HEAD, "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type, accept, mcp-protocol-version, mcp-session-id, authorization" } });
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST, OPTIONS" } });
  const raw = await request.text(); if (raw.length > LIMIT) return fail(null, -32600, "The request is too large.", 413);
  let m; try { m = JSON.parse(raw); } catch { return fail(null, -32700, "That isn't JSON.", 400); }
  if (!m || Array.isArray(m) || m.jsonrpc !== "2.0" || typeof m.method !== "string") return fail(m?.id, -32600, "Send one JSON-RPC 2.0 message.", 400);
  if (m.id === undefined) return new Response(null, { status: 202, headers: HEAD }); // a notification needs no answer
  const p = m.params || {};
  if (m.method === "initialize") return reply(m.id, { result: { protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: "whosbreached", title: NAME, version: "1.0.0" }, instructions: `Looks up cyber attacks that ${NAME} has published. ${ABOUT.note} ${ABOUT.license}` } });
  if (m.method === "ping") return reply(m.id, { result: {} });
  if (m.method === "tools/list") return reply(m.id, { result: { tools: TOOLS } });
  if (m.method !== "tools/call") return fail(m.id, -32601, "There is no such method.");
  const say = (data, isError = false) => reply(m.id, { result: { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }], ...(isError ? { isError } : { structuredContent: data }) } });
  if (p.name === "list_countries") return say({ countries: await countries(env) });
  if (p.name !== "search_attacks") return fail(m.id, -32602, "There is no such tool.");
  const { value, error } = readFilters(p.arguments && typeof p.arguments === "object" ? p.arguments : {});
  return error ? say(error, true) : say({ ...await search(env, value), about: ABOUT });
}
