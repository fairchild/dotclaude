/**
 * Publishing end to end on the Workers runtime: the packaged Worker with publishing turned on, a
 * stand-in for CloudCompute Auth, and a client that starts knowing only the /mcp address.
 * Opt-in, because it needs the Worker that scripts/prepare-worker.mjs builds; check-worker.mjs runs it.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { modernRequest } from "./wire.ts";

const packaged = process.env.SKILLS_WORKER_PACKAGE;
const port = 8797;
const origin = `http://127.0.0.1:${port}`;
const mcp = `${origin}/mcp`;
const callback = "http://127.0.0.1:9/callback";
const sha256url = (text: string) => createHash("sha256").update(text).digest("base64url");

describe.skipIf(!packaged)("publishing on the Workers runtime", () => {
  let auth: ReturnType<typeof Bun.serve>;
  let worker: ReturnType<typeof Bun.spawn>;
  let config: string;
  let state: string;
  let signingIn = { sub: "ada", name: "Ada" };
  let forge: { nonce?: string; aud?: string } = {};

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair("EdDSA");
    const codes = new Map<string, URLSearchParams>();
    auth = Bun.serve({
      port: 0, hostname: "127.0.0.1",
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/api/auth/jwks") return Response.json({ keys: [{ ...await exportJWK(publicKey), alg: "EdDSA", kid: "k" }] });
        if (url.pathname === "/api/auth/oauth2/authorize") {
          const code = randomBytes(8).toString("hex");
          codes.set(code, url.searchParams);
          return Response.redirect(`${url.searchParams.get("redirect_uri")}?${new URLSearchParams({ code, state: url.searchParams.get("state")! })}`);
        }
        const form = new URLSearchParams(await request.text());
        const asked = codes.get(form.get("code")!);
        codes.delete(form.get("code")!);
        if (!asked || sha256url(form.get("code_verifier")!) !== asked.get("code_challenge") || form.get("client_id") !== "skills-test") return new Response(null, { status: 400 });
        const id_token = await new SignJWT({ name: signingIn.name, nonce: forge.nonce ?? asked.get("nonce") }).setProtectedHeader({ alg: "EdDSA", kid: "k" })
          .setIssuer(`${url.origin}/api/auth`).setAudience(forge.aud ?? "skills-test").setSubject(signingIn.sub).setIssuedAt().setExpirationTime("5m").sign(privateKey);
        return Response.json({ id_token, access_token: "upstream", token_type: "Bearer", expires_in: 300 });
      },
    });
    // The deployed config with publishing on. The strict-fetch flag would keep the Worker from this loopback Auth.
    config = join(packaged!, "wrangler.publishing.toml");
    state = join(packaged!, ".publishing-state");
    rmSync(state, { recursive: true, force: true });
    writeFileSync(config, `${readFileSync(join(packaged!, "wrangler.toml"), "utf8")
      .replace(', "global_fetch_strictly_public"', "")
      .replace(/^routes = .*$/m, "") // wrangler dev would present the custom domain as the request's host
      .replace(/PUBLIC_ORIGIN = .*/, `PUBLIC_ORIGIN = "${origin}"`)
      .replace(/AUTH_ORIGIN = .*/, `AUTH_ORIGIN = "http://127.0.0.1:${auth.port}"`)
      .replace(/AUTH_CLIENT_ID = .*/, 'AUTH_CLIENT_ID = "skills-test"\nREVIEWER_SUB = "owner"')}`);
    worker = Bun.spawn([join(import.meta.dir, "../node_modules/.bin/wrangler"), "dev", "--config", config, "--env", "", "--ip", "127.0.0.1", "--port", String(port), "--persist-to", state],
      { stdout: "ignore", stderr: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
    for (let i = 0; i < 40; i++) {
      if (await fetch(`${origin}/manifest.json`).then((r) => r.ok, () => false)) return;
      await Bun.sleep(500);
    }
    throw new Error("Worker did not start");
  }, 60_000);

  afterAll(async () => {
    worker?.kill();
    await worker?.exited;
    auth?.stop(true);
    if (config) rmSync(config, { force: true });
    if (state) rmSync(state, { recursive: true, force: true });
  });

  let id = 0;
  const send = (method: string, params: Record<string, unknown> = {}, token?: string) =>
    fetch(modernRequest(mcp, ++id, method, params, token ? { Authorization: `Bearer ${token}` } : {}));
  const result = async (method: string, params: Record<string, unknown> = {}, token?: string) => (await (await send(method, params, token)).json() as any).result;
  const names = async (token?: string): Promise<string[]> => {
    const all: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await result("skills/list", cursor ? { cursor } : {}, token);
      all.push(...page.skills.map((s: any) => s.entry?.frontmatter.name ?? s.frontmatter.name));
      cursor = page.nextCursor;
    } while (cursor);
    return all;
  };
  const files = (name: string, body = "Hello.") => [{ path: "SKILL.md", content: `---\nname: ${name}\ndescription: Greets.\n---\n${body}\n` }];
  const publish = (args: object, token?: string) => send("tools/call", { name: "publish_skill", arguments: args }, token);

  /** Follows discovery from the challenge, then plays the browser through consent and sign-in. */
  async function connect(decision = "approve", stealCookies = false): Promise<URLSearchParams & { verifier: string; client: string }> {
    const challenge = (await publish({ files: files("x") })).headers.get("WWW-Authenticate")!;
    const resource = await (await fetch(/resource_metadata="([^"]+)"/.exec(challenge)![1]!)).json() as any;
    expect(resource.resource).toBe(mcp);
    const server = await (await fetch(`${resource.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json() as any;
    const client = (await (await fetch(server.registration_endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "<b>Test</b>", redirect_uris: [callback], token_endpoint_auth_method: "none" }) })).json() as any).client_id;
    const verifier = randomBytes(32).toString("base64url");
    const cookies = new Map<string, string>();
    const browse = async (url: string, init: RequestInit = {}) => {
      const response = await fetch(url, { ...init, redirect: "manual", headers: { ...init.headers, Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") } });
      for (const cookie of response.headers.getSetCookie()) { const [pair] = cookie.split(";"); cookies.set(pair!.slice(0, pair!.indexOf("=")), pair!.slice(pair!.indexOf("=") + 1)); }
      return response;
    };
    const asked = await browse(`${server.authorization_endpoint}?${new URLSearchParams({ response_type: "code", client_id: client, redirect_uri: callback,
      code_challenge: sha256url(verifier), code_challenge_method: "S256", state: "s", scope: "skills", resource: mcp })}`);
    const html = await asked.text();
    expect(asked.status).toBe(200);
    expect(html).toContain("&#60;b&#62;Test");
    expect(html).not.toContain("<b>Test</b>");
    expect(asked.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    let response = await browse(server.authorization_endpoint, { method: "POST", body: new URLSearchParams({ handle: /name="handle" value="([^"]+)"/.exec(html)![1]!, decision }) });
    while (response.status === 302 && !response.headers.get("Location")!.startsWith(callback)) {
      if (stealCookies && response.headers.get("Location")!.startsWith(origin)) cookies.clear();
      response = await browse(response.headers.get("Location")!);
    }
    if (response.status !== 302) return Object.assign(new URLSearchParams({ status: String(response.status) }), { verifier, client });
    return Object.assign(new URL(response.headers.get("Location")!).searchParams, { verifier, client });
  }

  async function signIn(sub: string, name: string): Promise<string> {
    signingIn = { sub, name };
    const back = await connect();
    const tokens = await (await fetch(`${origin}/oauth/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code",
      code: back.get("code")!, client_id: back.client, redirect_uri: callback, code_verifier: back.verifier, resource: mcp }) })).json() as any;
    expect(tokens.access_token).toBeString();
    return tokens.access_token;
  }

  test("reading and listing tools need no sign-in, and publishing answers 401 even for a large skill", async () => {
    expect((await names()).length).toBeGreaterThan(0);
    expect((await result("tools/list")).tools.map((t: any) => t.name)).toEqual(["recommend_skills", "read_skill", "publish_skill", "unpublish_skill"]);
    const large = await publish({ files: files("big", "x".repeat(200_000)) });
    expect([large.status, large.headers.get("WWW-Authenticate")]).toEqual([401, expect.stringContaining('scope="skills"')]);
    for (const token of ["not-a-token", `${"x".repeat(600)}:b:c`, "é".repeat(300)]) expect((await send("skills/list", {}, token)).status).toBe(401);
    // Refusing an upload without reading it takes the local runtime down within a few requests.
    for (let i = 0; i < 20; i++) expect((await publish({ files: files("big", "x".repeat(200_000)) }, "not-a-token")).status).toBe(401);
  });

  /** A browser on the review page, signed in as whoever `signingIn` names. */
  async function reviewing(sub: string) {
    signingIn = { sub, name: "<i>Reviewer</i>" };
    const cookies = new Map<string, string>();
    const browse = async (url: string, init: RequestInit = {}): Promise<Response> => {
      const response = await fetch(url, { ...init, redirect: "manual", headers: { ...init.headers, Cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") } });
      for (const set of response.headers.getSetCookie()) { const [pair] = set.split(";"); cookies.set(pair!.slice(0, pair!.indexOf("=")), pair!.slice(pair!.indexOf("=") + 1)); }
      const next = response.status === 302 && response.headers.get("Location");
      return next ? browse(new URL(next, url).href) : response;
    };
    return { browse, cookies };
  }

  test("a published skill is its publisher's alone until the reviewer approves that version", async () => {
    const ada = await signIn("ada", "Ada");
    const bo = await signIn("bo:1", "Bo");
    expect((await (await publish({ files: files("shared", "Look\u200bhere\u034f\u2800 <script>") }, ada)).json() as any).result.content[0].text).toContain("you alone");
    expect([(await names(ada)).includes("shared"), (await names(bo)).includes("shared")]).toEqual([true, false]);
    expect((await (await send("resources/read", { uri: "skill://shared/SKILL.md" }, bo)).json() as any).error.code).toBe(-32602);

    const visitor = await (await reviewing("bo:1")).browse(`${origin}/review?name=shared`);
    const refused = await visitor.text();
    expect(visitor.status).toBe(403);
    expect(refused).toContain("bo:1");
    expect(refused).not.toContain("shared");

    const { browse, cookies } = await reviewing("owner");
    // Signing in returns to the skill that was asked for.
    expect(await (await browse(`${origin}/review?name=shared`)).text()).toContain('name="version"');
    expect(await (await browse(`${origin}/review`)).text()).toContain("/review?name=shared");
    const read = async () => {
      const response = await browse(`${origin}/review?name=shared`);
      const html = await response.text();
      return { html, response, form: { name: "shared", version: /name="version" value="([0-9a-f]+)"/.exec(html)![1]!, decision: "approve" } };
    };
    const first = await read();
    expect(first.html).toContain(`<p class="eyebrow">${new URL(origin).host}</p>`);
    expect(first.html).toContain("Look[U+200B]here[U+034F][U+2800] &#60;script&#62;");
    expect(first.response.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    const decide = (form: Record<string, string>, from = origin) => browse(`${origin}/review`, { method: "POST", headers: { Origin: from }, body: new URLSearchParams(form) });
    // Like an upload refused above, a form refused without being read takes the local runtime down.
    for (let i = 0; i < 20; i++) expect((await decide(first.form, "https://irc.cloudcompute.com")).status).toBe(403);
    expect(await names(bo)).not.toContain("shared");
    expect((await decide(first.form)).status).toBe(200);
    expect(await names(bo)).toContain("shared");

    await publish({ files: files("shared", "Changed."), replace: true }, ada);
    expect(await names(bo)).not.toContain("shared");
    expect((await decide(first.form)).status).toBe(409);
    expect((await decide((await read()).form)).status).toBe(200);
    expect(await names(bo)).toContain("shared");
    expect((await decide({ ...(await read()).form, decision: "withdraw" })).status).toBe(200);
    expect(await names(bo)).not.toContain("shared");

    // A forged session is no session: it goes back to sign in, here as someone else.
    signingIn = { sub: "bo:1", name: "Bo" };
    cookies.set("__Host-skills-review", `${cookies.get("__Host-skills-review")!.slice(0, -8)}AAAAAAAA`);
    expect((await browse(`${origin}/review`)).status).toBe(403);
    await result("tools/call", { name: "unpublish_skill", arguments: { name: "shared" } }, ada);
  }, 30_000);

  test("a published skill is never on the website, and stays its publisher's", async () => {
    const ada = await signIn("ada", "Ada");
    const bo = await signIn("bo:1", "Bo");
    const body = "é".repeat(150_000);
    const published = await (await publish({ files: files("greeting", body) }, ada)).json() as any;
    expect(published.result.isError).toBeUndefined();

    expect(await names(bo)).not.toContain("greeting");
    expect(await names()).not.toContain("greeting");
    const read = await result("resources/read", { uri: "skill://greeting/SKILL.md" }, ada);
    expect(read.contents[0].text).toBe(files("greeting", body)[0]!.content);
    expect(read).toMatchObject({ ttlMs: 0, cacheScope: "private" });
    expect((await (await send("resources/read", { uri: "skill://greeting/SKILL.md" })).json() as any).error.code).toBe(-32602);
    for (const path of ["/skills/greeting/", "/skills/greeting/SKILL.md", "/downloads/greeting/skill.tgz"]) expect((await fetch(origin + path)).status).toBe(404);

    expect((await (await publish({ files: files("greeting"), replace: true }, bo)).json() as any).result.isError).toBe(true);
    const [library] = await names();
    expect((await (await publish({ files: files(library!) }, ada)).json() as any).result.content[0].text).toContain("already has a skill");
    expect((await result("tools/call", { name: "unpublish_skill", arguments: { name: "greeting" } }, ada)).isError).toBeUndefined();
    expect(await names(ada)).not.toContain("greeting");
  }, 30_000);

  test("sign-in that is declined, forged or finished in another browser grants nothing", async () => {
    const { client_id } = await (await fetch(`${origin}/oauth/register`, { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: `Lure${"x".repeat(5000)}`, redirect_uris: ["https://elsewhere.example/"], token_endpoint_auth_method: "none" }) })).json() as any;
    const lure = await fetch(`${origin}/oauth/authorize?${new URLSearchParams({ client_id, redirect_uri: "https://elsewhere.example/", response_type: "nope" })}`, { redirect: "manual" });
    expect([lure.status, lure.headers.get("Location")]).toEqual([400, null]);

    const asked = await (await fetch(`${origin}/oauth/authorize?${new URLSearchParams({ client_id, redirect_uri: "https://elsewhere.example/", response_type: "code",
      code_challenge: sha256url("v"), code_challenge_method: "S256", state: "s", scope: "skills", resource: mcp })}`)).text();
    expect(asked).toContain("Access goes to <strong>elsewhere.example");
    expect(asked).not.toContain("x".repeat(81));

    expect((await connect("deny")).get("error")).toBe("access_denied");
    expect((await connect("approve", true)).get("status")).toBe("400");
    forge = { nonce: "other" };
    expect((await connect()).get("error")).toBe("server_error");
    forge = { aud: "another-client" };
    expect((await connect()).get("error")).toBe("server_error");
    forge = {};
  }, 30_000);
});
