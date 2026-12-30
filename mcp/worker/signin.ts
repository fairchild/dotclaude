/**
 * Sign-in for the hosted server: who is publishing.
 *
 * MCP clients need an authorization server that accepts clients it has never
 * met. CloudCompute Auth registers its clients by hand, so this Worker is that
 * server for its own /mcp and sends people to CloudCompute Auth to say who
 * they are. The order is fixed: consent to the asking app, then sign in, then
 * a token good only here. CloudCompute's own tokens are never stored or passed on.
 *
 * The review page signs in the same way without an asking app. Its session is the
 * ID token in the reviewer's own browser, checked on every request.
 */
import {
  AuthorizationError, CimdFetchError, OAuthAuthorizationServer, authorizationErrorRedirect,
  type ConsentDescription, type OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { createRemoteJWKSet, jwtVerify } from "jose";

import { escape, pagesOf, redirect, type Page } from "./page.ts";
import { REVIEW, review } from "./review.ts";
import type { Person, ShelfStub } from "./shelf.ts";

export interface SignInEnv {
  /** The provider's store. Publishing is off until this and AUTH_CLIENT_ID are configured. */
  OAUTH_KV?: unknown;
  SHELF?: { idFromName(name: string): unknown; get(id: unknown): ShelfStub };
  /** Where clients reach this server; it names the token issuer and audience, so it is never read from a request. */
  PUBLIC_ORIGIN?: string;
  AUTH_ORIGIN?: string;
  AUTH_CLIENT_ID?: string;
  /** The account that approves skills for everyone, by its ID at Auth. Without it nothing published is shared. */
  REVIEWER_SUB?: string;
}
type Configured = Required<Omit<SignInEnv, "REVIEWER_SUB">> & Pick<SignInEnv, "REVIEWER_SUB">;
interface ExecutionContext { waitUntil(promise: Promise<unknown>): void }

const SCOPE = "skills";
const AUTHORIZE = "/oauth/authorize";
const CALLBACK = "/oauth/callback";
/** Browsers accept a __Host- cookie only from this exact host, so a sibling site can't plant one. */
const SESSION = "__Host-skills-review";
const STARTED = "__Host-skills-review-start";
/** The skill someone was opening when they were sent to sign in, kept so they return to it. */
const SKILL_NAME = /^[a-z0-9-]{1,64}$/;
const METADATA = "/.well-known/oauth-protected-resource";
const PROVIDER_PATHS = new Set(["/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/token"]);

const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
const cookieOf = (request: Request, name: string) =>
  request.headers.get("Cookie")?.split(/; */).find((pair) => pair.startsWith(`${name}=`))?.slice(name.length + 1);
const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
/** A name someone else chose, fit to show on one line. */
const displayName = (text: string) => [...text.toWellFormed().replace(/[\p{Cc}\p{Cf}]/gu, "").trim()].slice(0, 80).join("");

const jwks = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
function keysOf(issuer: string): ReturnType<typeof createRemoteJWKSet> {
  let keys = jwks.get(issuer);
  if (!keys) jwks.set(issuer, (keys = createRemoteJWKSet(new URL(`${issuer}/jwks`))));
  return keys;
}

function consentPage(page: Page, details: ConsentDescription, handle: string, headers: Headers): Response {
  const name = displayName(details.clientName) || "this app";
  const app = escape(name);
  return page(`Connect ${name}?`, `
<p class="description">${app} will be able to read skills approved for signed-in members, and publish, replace or remove skills as you.</p>
<p class="meta">Access goes to <strong>${escape(details.redirectHost)}</strong> · ${details.clientDomain ? `Published by <strong>${escape(details.clientDomain)}</strong>` : "App name not verified"}</p>
${details.redirectIsLoopback ? "<p><strong>This sends access to an app on your computer.</strong> Continue only if you just started connecting from it.</p>" : ""}
<form method="post" action="${AUTHORIZE}"><input type="hidden" name="handle" value="${escape(handle)}">
<button class="primary" name="decision" value="approve">Continue to sign in</button> <button name="decision" value="deny">Cancel</button></form>`, 200, headers);
}

const startAgain = (page: Page, reason: string) => page("Start again", `<p class="description">${escape(reason)}</p><p>Go back to your app and connect again.</p>`, 400);

export class SignIn {
  private readonly origin: string;
  private readonly page: Page;
  private readonly resource: string;
  private readonly issuer: string;
  private readonly server: OAuthAuthorizationServer<Configured>;

  private constructor(private readonly env: Configured) {
    this.origin = new URL(env.PUBLIC_ORIGIN).origin;
    this.page = pagesOf(this.origin);
    this.resource = `${this.origin}/mcp`;
    this.issuer = `${new URL(env.AUTH_ORIGIN).origin}/api/auth`;
    this.server = new OAuthAuthorizationServer<Configured>({
      issuer: this.origin,
      resources: [this.resource],
      scopesSupported: [SCOPE, "offline_access"],
      authorizeEndpoint: AUTHORIZE,
      tokenEndpoint: "/oauth/token",
      clientRegistrationEndpoint: "/oauth/register",
      clientIdMetadataDocumentEnabled: strictFetch(),
    });
  }

  /** Undefined unless every binding is present, which leaves the server read-only. */
  static from(env: SignInEnv): SignIn | undefined {
    const { OAUTH_KV, SHELF, PUBLIC_ORIGIN, AUTH_ORIGIN, AUTH_CLIENT_ID } = env;
    return OAUTH_KV && SHELF && PUBLIC_ORIGIN && AUTH_ORIGIN && AUTH_CLIENT_ID ? new SignIn(env as Configured) : undefined;
  }

  shelf(): ShelfStub {
    return this.env.SHELF.get(this.env.SHELF.idFromName("shelf"));
  }

  /** The bearer token's owner; undefined without a token, null when the token is not valid here. */
  async person(request: Request): Promise<Person | null | undefined> {
    const header = request.headers.get("Authorization");
    if (header === null) return undefined;
    const token = /^Bearer +([!-~]+)$/i.exec(header)?.[1];
    // Longer than any token issued here, and too long for the store to look up.
    const valid = token && token.length <= 400 && await this.server.validateToken(this.resource, token, this.env);
    if (!valid || !valid.scope?.includes(SCOPE)) return null;
    const { sub, name } = valid.props as Person;
    return { sub, name };
  }

  challenge(): Response {
    const description = "Sign in with cloudcompute.com to continue";
    return Response.json({ error: "invalid_token", error_description: description }, {
      status: 401,
      headers: {
        "Cache-Control": "no-store",
        "WWW-Authenticate": `Bearer error="invalid_token", error_description="${description}", resource_metadata="${this.origin}${METADATA}/mcp", scope="${SCOPE}"`,
      },
    });
  }

  /** Answers the OAuth routes; undefined for any other path. */
  async route(request: Request, ctx: ExecutionContext): Promise<Response | undefined> {
    const { pathname } = new URL(request.url);
    if (PROVIDER_PATHS.has(pathname)) return this.server.fetch(request, this.env, ctx as never);
    if (pathname === METADATA || pathname === `${METADATA}/mcp`) {
      return Response.json({
        resource: this.resource, authorization_servers: [this.origin], scopes_supported: [SCOPE],
        bearer_methods_supported: ["header"], resource_name: "CloudCompute Skills",
      }, { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "max-age=300" } });
    }
    if (pathname === REVIEW) return this.review(request);
    if (pathname !== AUTHORIZE && pathname !== CALLBACK) return undefined;
    if (pathname === CALLBACK && request.method === "GET" && cookieOf(request, STARTED)?.split(".")[0] === new URL(request.url).searchParams.get("state")) return this.startReview(request);
    const oauth = this.server.getOAuthApi(this.env);
    try {
      if (pathname === CALLBACK && request.method === "GET") return await this.finish(request, oauth);
      if (pathname === AUTHORIZE && request.method === "GET") return await this.ask(request, oauth);
      if (pathname === AUTHORIZE && request.method === "POST") return await this.decide(request, oauth);
      return new Response("Method not allowed", { status: 405, headers: { Allow: pathname === CALLBACK ? "GET" : "GET, POST" } });
    } catch (error) {
      // Anyone can register a client, so before consent an error stays here instead of forwarding to its address.
      if (error instanceof AuthorizationError) return error.redirectTo && !(pathname === AUTHORIZE && request.method === "GET") ? redirect(error.redirectTo) : startAgain(this.page, error.description || "This request is not valid.");
      if (error instanceof CimdFetchError) return startAgain(this.page, "The app asking for access could not be verified.");
      throw error;
    }
  }

  private async ask(request: Request, oauth: OAuthHelpers): Promise<Response> {
    const asked = await oauth.parseAuthRequest(request);
    const details = await oauth.describeConsent(asked);
    const { handle, headers } = await oauth.beginConsent(asked);
    return consentPage(this.page, details, handle, headers);
  }

  private async decide(request: Request, oauth: OAuthHelpers): Promise<Response> {
    const form = await request.clone().formData().catch(() => new FormData());
    const handle = String(form.get("handle") ?? "");
    if (form.get("decision") !== "approve") {
      const denied = await oauth.denyConsent(request, handle);
      return redirect(denied.redirectTo, denied.headers);
    }
    const approved = await oauth.approveConsent(request, handle, { scope: [SCOPE] });
    const verifier = random();
    const nonce = random();
    const { state, headers } = await oauth.beginUpstream(approved.request, { data: { verifier, nonce }, headers: approved.headers });
    return this.leave(state, verifier, nonce, headers);
  }

  private async leave(state: string, verifier: string, nonce: string, headers: Headers): Promise<Response> {
    const challenge = base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    return redirect(`${this.issuer}/oauth2/authorize?${new URLSearchParams({
      client_id: this.env.AUTH_CLIENT_ID, redirect_uri: `${this.origin}${CALLBACK}`, response_type: "code",
      scope: "openid profile", code_challenge: challenge, code_challenge_method: "S256", state, nonce,
    })}`, headers);
  }

  /** The review page for whoever is signed in there, or a trip to sign in. */
  private async review(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, POST" } });
    // Read before any answer: the runtime can drop the connection when a body is left unread.
    const form = request.method === "POST" ? await request.formData().catch(() => new FormData()) : undefined;
    const session = cookieOf(request, SESSION);
    const person = session && await this.verify(session).catch(() => undefined);
    if (person) return review(request, { person, reviewer: this.env.REVIEWER_SUB, origin: this.origin, shelf: this.shelf(), form });
    const [state, verifier, nonce] = [random(), random(), random()];
    const name = String(form?.get("name") ?? new URL(request.url).searchParams.get("name") ?? "");
    return this.leave(state, verifier, nonce, new Headers({ "Set-Cookie": cookie(STARTED, [state, verifier, nonce, SKILL_NAME.test(name) ? name : ""].join("."), 600) }));
  }

  /** Back from signing in for the review page. The cookie ties the answer to the browser that asked. */
  private async startReview(request: Request): Promise<Response> {
    const [, verifier = "", nonce = "", name = ""] = cookieOf(request, STARTED)!.split(".");
    const headers = new Headers({ "Set-Cookie": cookie(STARTED, "", 0) });
    const failed = () => this.page("Sign-in didn't finish", `<p><a href="${REVIEW}">Try again</a></p>`, 400, headers);
    const code = new URL(request.url).searchParams.get("code");
    if (!code) return failed();
    try {
      const idToken = await this.exchange(code, verifier);
      await this.verify(idToken, nonce);
      headers.append("Set-Cookie", cookie(SESSION, idToken, 3600));
    } catch (error) {
      console.error("review sign-in failed:", error instanceof Error ? error.message : "unknown error");
      return failed();
    }
    return redirect(SKILL_NAME.test(name) ? `${REVIEW}?name=${name}` : REVIEW, headers);
  }

  private async finish(request: Request, oauth: OAuthHelpers): Promise<Response> {
    const { request: asked, data, headers } = await oauth.finishUpstream<{ verifier: string; nonce: string }>(request);
    const code = new URL(request.url).searchParams.get("code");
    if (!code) return redirect(authorizationErrorRedirect(asked, "access_denied"), headers);
    let person: Person;
    try {
      person = await this.verify(await this.exchange(code, data.verifier), data.nonce);
    } catch (error) {
      console.error("sign-in failed:", error instanceof Error ? error.message : "unknown error");
      return redirect(authorizationErrorRedirect(asked, "server_error", "Sign-in could not be completed"), headers);
    }
    const { redirectTo } = await oauth.completeAuthorization({
      request: asked,
      // The provider reserves ":" in user ids.
      userId: encodeURIComponent(person.sub),
      metadata: {},
      scope: [SCOPE],
      props: person,
    });
    return redirect(redirectTo, headers);
  }

  /** Trades the code for an ID token. Nothing else from Auth is kept. */
  private async exchange(code: string, verifier: string): Promise<string> {
    const response = await fetch(`${this.issuer}/oauth2/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code", code, code_verifier: verifier,
        client_id: this.env.AUTH_CLIENT_ID, redirect_uri: `${this.origin}${CALLBACK}`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`token exchange answered ${response.status}`);
    const { id_token: idToken } = await response.json() as { id_token?: unknown };
    if (typeof idToken !== "string") throw new Error("no ID token");
    return idToken;
  }

  /** Who an ID token names, if Auth issued it to this server within the hour. */
  private async verify(idToken: string, nonce?: string): Promise<Person> {
    const { payload } = await jwtVerify(idToken, keysOf(this.issuer), {
      issuer: this.issuer, audience: this.env.AUTH_CLIENT_ID, algorithms: ["EdDSA"], requiredClaims: ["sub", "exp", "iat"], maxTokenAge: "1h",
    });
    if (nonce !== undefined && payload.nonce !== nonce) throw new Error("nonce mismatch");
    if (!payload.sub || payload.sub.length > 200) throw new Error("unusable subject");
    const name = typeof payload.name === "string" ? displayName(payload.name) : "";
    return { sub: payload.sub, name: name || "A cloudcompute.com member" };
  }
}

/** Client ID Metadata Documents need fetches that cannot reach private addresses; wrangler.toml sets the flag. */
function strictFetch(): boolean {
  const runtime = (globalThis as { Cloudflare?: { compatibilityFlags?: Record<string, boolean> } }).Cloudflare;
  return runtime?.compatibilityFlags?.global_fetch_strictly_public === true;
}
