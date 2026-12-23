import { LayeredStore, discardBody, handleRequest, serve, type Env as BaseEnv, type HostedPublishing, type Served } from "../http.ts";
import { shelfPublisher, shelfStore, type Person } from "./shelf.ts";
import { SignIn, type SignInEnv } from "./signin.ts";

export { Shelf } from "./shelf.ts";

interface Env extends BaseEnv, SignInEnv {
  METRICS?: { writeDataPoint(point: { blobs?: string[]; doubles?: number[]; indexes?: string[] }): void };
  POSTHOG_API_KEY?: string;
  POSTHOG_HOST?: string;
}
interface ExecutionContext { waitUntil(promise: Promise<unknown>): void }

/**
 * Product-level event: one `skill_used` per skill-scoped request, alongside
 * the Analytics Engine firehose. Fire-and-forget via waitUntil so ingestion
 * latency never touches the response.
 */
function emitPosthog(env: Env, ctx: ExecutionContext | undefined, request: Request, served: Served, latencyMs: number): void {
  if (!env.POSTHOG_API_KEY || !served.skill) return;
  const cf = (request as { cf?: { country?: string; colo?: string } }).cf;
  const label = (request.headers.get("x-skills-client") ?? "").slice(0, 32);
  const send = fetch(`${env.POSTHOG_HOST ?? "https://us.i.posthog.com"}/i/v0/e/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: env.POSTHOG_API_KEY,
      event: "skill_used",
      distinct_id: label || "public",
      properties: {
        $process_person_profile: false,
        skill: served.skill,
        method: served.method,
        outcome: served.outcome,
        client_label: label,
        user_agent: (request.headers.get("user-agent") ?? "").slice(0, 96),
        country: cf?.country ?? "",
        colo: cf?.colo ?? "",
        latency_ms: latencyMs,
        response_bytes: served.responseBytes,
        transport: "hosted-worker",
      },
    }),
  }).catch(() => {});
  ctx ? ctx.waitUntil(send) : void send;
}

function record(env: Env, request: Request, served: Served, latencyMs: number): void {
  try {
    const cf = (request as { cf?: { country?: string; colo?: string } }).cf;
    env.METRICS?.writeDataPoint({
      blobs: [
        served.method.slice(0, 64),
        served.skill.slice(0, 64),
        served.outcome.slice(0, 32),
        (request.headers.get("x-skills-client") ?? "").slice(0, 32),
        (request.headers.get("user-agent") ?? "").slice(0, 96),
        cf?.country ?? "",
        cf?.colo ?? "",
      ],
      doubles: [latencyMs, served.responseBytes],
      indexes: [served.method.slice(0, 64)],
    });
  } catch {
    // metrics must never take a request down with them
  }
}

/** TLS policy is this deployment's call; RFC 6797 sends HSTS only over HTTPS. */
function transportSecurity(url: URL, response: Response): Response {
  if (url.protocol !== "https:") return response;
  const headers = new Headers(response.headers);
  headers.set("Strict-Transport-Security", "max-age=31536000");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Crawl policy is this deployment's call. `ai-train` is left unstated for the operator to decide. */
function robots(request: Request, url: URL): Response {
  if (!["GET", "HEAD"].includes(request.method)) {
    return new Response(request.method === "HEAD" ? null : "Use GET or HEAD", { status: 405, headers: { "Content-Type": "text/plain; charset=utf-8", Allow: "GET, HEAD" } });
  }
  const body = `User-agent: *\nContent-Signal: search=yes, ai-input=yes\nAllow: /\n\nSitemap: ${url.origin}/sitemap.xml\n`;
  return new Response(request.method === "HEAD" ? null : body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

const AUDIENCE = "everyone signed in with a cloudcompute.com account, but not on the public website";

function publishing(signIn: SignIn, person: Person | undefined): HostedPublishing {
  const offer = { audience: AUDIENCE, challenge: () => signIn.challenge() };
  if (!person) return offer;
  const shelf = signIn.shelf();
  let reserved = new Set<string>();
  return {
    ...offer,
    member: {
      async store(library) {
        reserved = new Set(library.skills().map(({ entry }) => entry.frontmatter.name));
        return new LayeredStore([library, await shelfStore(shelf)]);
      },
      publisher: shelfPublisher(shelf, person, (name) => reserved.has(name)),
    },
  };
}

/** An expired token is challenged on any method, reads included, so the client refreshes instead of losing members' skills. */
async function serveMcp(request: Request, env: Env, signIn: SignIn | undefined): Promise<Served> {
  if (!signIn) return serve(request, env);
  const person = await signIn.person(request);
  if (person === null) {
    await discardBody(request);
    return { response: signIn.challenge(), method: "<rejected>", skill: "", outcome: "http:401", responseBytes: 0 };
  }
  return serve(request, env, publishing(signIn, person));
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/robots.txt") return transportSecurity(url, robots(request, url));
    const signIn = SignIn.from(env);
    if (url.pathname !== "/mcp") {
      const signInPage = await signIn?.route(request, ctx ?? { waitUntil() {} });
      if (signInPage) return transportSecurity(url, signInPage);
      return transportSecurity(url, await handleRequest(request, env));
    }
    const started = Date.now();
    const served = await serveMcp(request, env, signIn);
    const latencyMs = Date.now() - started;
    record(env, request, served, latencyMs);
    emitPosthog(env, ctx, request, served, latencyMs);
    return transportSecurity(url, served.response);
  },
};
