import { createMcpHandler, type CacheHint, type McpHttpHandler } from "@modelcontextprotocol/server";

import { createSkillsServer } from "../core/server.ts";
import { PUBLISH_TOOLS, type Publisher } from "../core/publish.ts";
import { SnapshotStore, type SkillStore, type StoredSkill } from "../core/store.ts";
import { withTimeout } from "../core/timeout.ts";
import { parseSkillUri } from "../core/types.ts";
import { serveHttp } from "./http.ts";
import { negotiate } from "./accept.ts";

export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  ALLOWED_ORIGINS?: string;
  /** Identity announced to clients; a deployment names itself, everyone else gets the package name. */
  SERVER_NAME?: string;
}

/** A snapshot is immutable per deployment, so any client may reuse a result for five minutes. */
const SNAPSHOT_CACHE: Required<CacheHint> = { ttlMs: 300_000, cacheScope: "public" };

const manifests = new WeakMap<Env["ASSETS"], { skills: StoredSkill[] }>();

async function loadStore(assets: Env["ASSETS"]): Promise<SnapshotStore> {
  let manifest = manifests.get(assets);
  if (!manifest) {
    const response = await assets.fetch(new Request("https://assets.local/manifest.json"));
    if (!response.ok) throw new Error(`manifest.json missing from assets (${response.status})`);
    manifest = (await response.json()) as { skills: StoredSkill[] };
    manifests.set(assets, manifest);
  }
  return new SnapshotStore(manifest.skills, async (name, rel) => {
    const path = `/skills/${[name, ...rel.split("/")].map(encodeURIComponent).join("/")}`;
    const asset = await assets.fetch(new Request(`https://assets.local${path}`));
    return asset.ok ? new Uint8Array(await asset.arrayBuffer()) : null;
  });
}

const MAX_BODY_BYTES = 64 * 1024;
/** Room for a whole skill in base64 and JSON escapes, for signed-in callers only. */
const MAX_MEMBER_BODY_BYTES = 3 * 1024 * 1024;

/** A signed-in caller: what they can read beyond the snapshot, and how they publish. */
export interface Member {
  publisher(library: SkillStore): Publisher;
  store(library: SkillStore): Promise<SkillStore>;
}

/** Offers the publishing tools. Reading stays anonymous; calling one without a `member` is challenged. */
export interface HostedPublishing {
  audience: string;
  member?: Member;
  /** The 401 that starts a client's sign-in; it has to be the HTTP response, not a tool result. */
  challenge(): Response;
}

/** Requests that never read a skill, so they work without fetching what members published. */
const libraryOnly = (method: string, tool: unknown) =>
  method === "server/discover" || method === "tools/list" || (method === "tools/call" && PUBLISH_TOOLS.has(String(tool)));

/** One SDK handler per assets binding and announced name; it serves 2026-07-28 and rejects anything older. */
const handlers = new WeakMap<Env["ASSETS"], Map<string, McpHttpHandler>>();

function handlerFor(env: Env, publishing?: HostedPublishing): McpHttpHandler {
  const { ASSETS: assets, SERVER_NAME: name = "skill-server" } = env;
  const audience = publishing?.audience;
  // The cache key is everything the factory reads, so a cached handler never serves another env's values.
  const key = JSON.stringify([name, audience]);
  let byName = handlers.get(assets);
  if (!byName) handlers.set(assets, (byName = new Map()));
  let handler = byName.get(key);
  if (!handler) {
    handler = createMcpHandler(
      async ({ authInfo }) => {
        const library = await loadStore(assets);
        // One person's view travels with their request, so it is never shared and never marked cacheable.
        const member = authInfo?.extra?.member as Member | undefined;
        return member && audience
          ? createSkillsServer(authInfo?.extra?.libraryOnly ? library : await member.store(library), { name, publishing: { audience, publisher: member.publisher(library) } })
          : createSkillsServer(library, { name, cache: SNAPSHOT_CACHE, ...(audience ? { publishing: { audience } } : {}) });
      },
      // readBody has already held anonymous callers to their smaller limit.
      { legacy: "reject", responseMode: "json", maxRequestBodySize: MAX_MEMBER_BODY_BYTES },
    );
    byName.set(key, handler);
  }
  return handler;
}

/** What one request resolves to, for both the HTTP reply and the datapoint. */
export interface Served {
  response: Response;
  method: string; // JSON-RPC method, or http:<verb> / <unparsed> / <batch>
  skill: string;
  outcome: string; // ok | notification | error:<code> | error:tool | http:<status>
  responseBytes: number;
}

type Id = string | number | null;

function json(body: unknown, status = 200): { response: Response; bytes: number } {
  const text = JSON.stringify(body);
  return {
    bytes: new TextEncoder().encode(text).byteLength,
    response: new Response(text, { status, headers: { "Content-Type": "application/json" } }),
  };
}

function idOf(parsed: unknown): Id {
  const id = (parsed as { id?: unknown } | null)?.id;
  // Echoed in gate rejections, so a string id is bounded like any other reflected input.
  return typeof id === "number" || (typeof id === "string" && id.length <= 200) ? id : null;
}

function outcomeOf(reply: unknown): string {
  const { error, result } = (reply ?? {}) as { error?: { code?: unknown }; result?: { isError?: unknown } };
  if (error) return `error:${error.code}`;
  return result?.isError === true ? "error:tool" : "ok";
}

/** Passes an upload along chunk by chunk and answers its size, or why it could not be read. */
async function drain(request: Request, limit: number, take: (chunk: Uint8Array) => void): Promise<number | "too-large" | "unreadable"> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (!Number.isFinite(declared) || declared < 0 || declared > limit) return "too-large";
  const reader = request.body?.getReader();
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > limit) {
          void reader.cancel().catch(() => {});
          return "too-large";
        }
        take(value);
      }
    } catch { return "unreadable"; }
    finally { reader.releaseLock(); }
  }
  return size;
}

async function readBody(request: Request, limit: number): Promise<Uint8Array | "too-large" | "unreadable"> {
  const chunks: Uint8Array[] = [];
  const size = await drain(request, limit, (chunk) => chunks.push(chunk));
  if (typeof size === "string") return size;
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

/** Read an upload before refusing it: a runtime or proxy may drop the connection over one left unread. */
export async function discardBody(request: Request): Promise<void> {
  await drain(request, MAX_MEMBER_BODY_BYTES, () => {});
}

export async function serve(request: Request, env: Env, publishing?: HostedPublishing): Promise<Served> {
  let id: Id = null;
  const reject = (status: number, message: string, code = -32600): Served => {
    const { response, bytes } = json({ jsonrpc: "2.0", id, error: { code, message } }, status);
    return { response, method: "<rejected>", skill: "", outcome: `http:${status}`, responseBytes: bytes };
  };
  const origin = request.headers.get("Origin");
  const allowed = [new URL(request.url).origin, ...(env.ALLOWED_ORIGINS?.split(",").map(s => s.trim()) ?? [])];
  if (origin !== null && !allowed.includes(origin)) return reject(403, "Origin not allowed");
  if (request.method !== "POST") {
    return {
      response: new Response("stateless server: POST a JSON-RPC message", {
        status: 405,
        headers: { Allow: "POST" },
      }),
      method: `http:${request.method}`,
      skill: "",
      outcome: "http:405",
      responseBytes: 0,
    };
  }

  const signIn = (): Served => ({ response: publishing!.challenge(), method: "tools/call", skill: "", outcome: "http:401", responseBytes: 0 });
  const needsSignIn = (method: unknown, tool: unknown) =>
    publishing && !publishing.member && method === "tools/call" && typeof tool === "string" && PUBLISH_TOOLS.has(tool);
  // Judged from the headers first: a whole skill is over the anonymous limit, and 413 would hide the sign-in.
  if (needsSignIn(request.headers.get("Mcp-Method"), request.headers.get("Mcp-Name"))) {
    await discardBody(request);
    return signIn();
  }

  const body = await readBody(request, publishing?.member ? MAX_MEMBER_BODY_BYTES : MAX_BODY_BYTES);
  if (body === "too-large") return reject(413, "Request body too large");
  if (body === "unreadable") return reject(400, "Cannot read request body");
  let parsed: unknown;
  let parseable = true;
  try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)); }
  catch { parseable = false; }
  id = idOf(parsed);
  if (request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return reject(415, "Use application/json");
  if (!negotiate(request.headers.get("Accept"), [{ contentType: "application/json" }])) return reject(406, "Accept application/json");
  if (!parseable) return reject(400, "Parse error", -32700);

  const method = Array.isArray(parsed) ? "<batch>"
    : typeof (parsed as { method?: unknown })?.method === "string" ? String((parsed as { method: string }).method) : "<response>";
  const params = (parsed as { params?: { uri?: unknown; name?: unknown; arguments?: { name?: unknown } } } | null)?.params;
  if (needsSignIn(method, params?.name)) return signIn();
  // A recommended task's text is the caller's own words, so it is never recorded.
  const opened = method === "tools/call" && params?.name === "read_skill" ? params.arguments?.name : undefined;
  const named = typeof params?.uri === "string" ? (parseSkillUri(params.uri)?.[0] ?? "") : typeof opened === "string" ? opened : "";

  try {
    // Usage metrics name public skills only: not what members publish, and not whatever else a caller typed.
    const skill = named && (await loadStore(env.ASSETS)).skills().some((s) => s.entry.frontmatter.name === named) ? named : "";
    // The gates above already bounded, read and parsed the body, so the SDK takes it as parsed.
    const answer = await withTimeout(() => handlerFor(env, publishing).fetch(request, {
      parsedBody: parsed,
      ...(publishing?.member ? { authInfo: { token: "", clientId: "", scopes: [], extra: { member: publishing.member, libraryOnly: libraryOnly(method, params?.name) } } } : {}),
    }), 10_000, "handler timeout");
    const text = await answer.text();
    let reply: unknown = null;
    try { reply = text ? JSON.parse(text) : null; } catch {}
    return {
      response: new Response(text || null, { status: answer.status, headers: answer.headers }),
      method,
      skill,
      outcome: answer.status === 202 ? "notification" : reply ? outcomeOf(reply) : `http:${answer.status}`,
      responseBytes: new TextEncoder().encode(text).byteLength,
    };
  } catch {
    return reject(500, "Request handler failed", -32603);
  }
}


export async function handleRequest(request: Request, env: Env): Promise<Response> {
  if (new URL(request.url).pathname !== "/mcp") return serveHttp(request, env.ASSETS, async () => (await loadStore(env.ASSETS)).skills());
  return (await serve(request, env)).response;
}
